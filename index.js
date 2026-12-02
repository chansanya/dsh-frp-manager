/**
 * frp-manager — DSH Host plugin that gives the agent tools to manage frpc
 * tunnels without restarting frpc, so the dsh-web control tunnel stays up.
 *
 * Two backends, auto-detected:
 *   - store (frpc >= 0.68): CRUD over /api/store/proxies, instant.
 *   - file  (frpc 0.52–0.67): edit frpc.toml (add/remove proxy blocks + start
 *     whitelist) then hot-reload via /api/reload. Backs up before writing and
 *     rolls back when reload fails, so a mistake never breaks running tunnels.
 *
 * Everything is HTTP (admin API) + local fs; the frpc CLI / interop is not
 * needed. Reachability of the admin API across WSL↔Windows is a config concern
 * (mirrored networking → 127.0.0.1, or NAT → the host gateway IP).
 */

import { defineTool } from '@deepseek-ai/dsh-tools'
import z from '@deepseek-ai/schemastery'
import { readFile, writeFile } from 'node:fs/promises'
import {
  addProxyToContent,
  listFileProxies,
  removeProxyFromContent,
  splitLines,
  toLocalPath,
} from './lib/toml.js'

export const name = 'frp-manager'
export const inject = ['tools']

export const Config = z.object({
  mode: z.string().volatile().default('auto'),
  frpcAdminUrl: z.string().volatile().default('http://127.0.0.1:7400'),
  adminUser: z.string().volatile().default('admin'),
  adminPassword: z.string().volatile().default(''),
  frpcConfigPath: z.string().volatile().default(''),
  protectedNames: z.array(z.string()).volatile().default(['dsh-web', 'rdp-tcp', 'magpie']),
  requestTimeoutMs: z.number().volatile().default(10000),
})

const PROXY_TYPES = ['tcp', 'udp', 'http', 'https', 'tcpmux', 'stcp', 'sudp', 'xtcp']
const MODES = ['auto', 'store', 'file']

/* ------------------------------------------------------------------ */
/* config                                                              */
/* ------------------------------------------------------------------ */

function read(value) {
  return value && typeof value.get === 'function' ? value.get() : value
}

function resolveConfig(raw) {
  return {
    mode: MODES.includes(read(raw.mode)) ? read(raw.mode) : 'auto',
    frpcAdminUrl: read(raw.frpcAdminUrl) || 'http://127.0.0.1:7400',
    adminUser: read(raw.adminUser) ?? 'admin',
    adminPassword: read(raw.adminPassword) ?? '',
    frpcConfigPath: read(raw.frpcConfigPath) || '',
    protectedNames: Array.isArray(read(raw.protectedNames)) ? read(raw.protectedNames) : ['dsh-web', 'rdp-tcp', 'magpie'],
    requestTimeoutMs: Number.isFinite(read(raw.requestTimeoutMs)) && read(raw.requestTimeoutMs) > 0 ? read(raw.requestTimeoutMs) : 10000,
  }
}

/* ------------------------------------------------------------------ */
/* admin API client                                                    */
/* ------------------------------------------------------------------ */

function apiRequest(cfg, path, init = {}) {
  const base = String(cfg.frpcAdminUrl).replace(/\/+$/, '')
  const headers = { ...(init.headers ?? {}) }
  if (cfg.adminUser || cfg.adminPassword) {
    headers.Authorization = `Basic ${Buffer.from(`${cfg.adminUser}:${cfg.adminPassword}`, 'utf8').toString('base64')}`
  }
  return fetch(base + path, { ...init, headers, signal: AbortSignal.timeout(cfg.requestTimeoutMs) })
}

async function readBody(res, what) {
  const text = await res.text().catch(() => '')
  let data = null
  if (text) {
    try { data = JSON.parse(text) } catch { data = text }
  }
  if (!res.ok) {
    const detail = typeof data === 'string' ? data.slice(0, 400) : JSON.stringify(data).slice(0, 400)
    throw new Error(`${what} 失败 (HTTP ${res.status}): ${detail || res.statusText}`)
  }
  return data
}

async function resolveMode(cfg) {
  if (cfg.mode === 'store' || cfg.mode === 'file') return cfg.mode
  try {
    const res = await apiRequest(cfg, '/api/store/proxies')
    if (res.status === 200) return 'store'
    if (res.status === 404) return 'file'
    const st = await apiRequest(cfg, '/api/status')
    if (st.ok) return 'file'
    throw new Error(`frpc admin API 可达但探测异常 (store=${res.status}, status=${st.status})`)
  } catch (error) {
    if (error instanceof Error && /fetch failed|ECONNREFUSED|ETIMEDOUT|AbortError|timed out/i.test(error.message)) {
      throw new Error(`无法连接 frpc admin API (${cfg.frpcAdminUrl}): ${error.message}。`
        + '纯 Windows 用 http://127.0.0.1:7400;WSL 需 networkingMode=mirrored 或填宿主机网关 IP。')
    }
    throw error
  }
}

async function frpcVersion(cfg) {
  try {
    const res = await apiRequest(cfg, '/api/version')
    if (res.ok) {
      const data = await res.json().catch(() => null)
      if (data && typeof data === 'object' && data.version) return String(data.version)
    }
  } catch { /* non-fatal */ }
  return 'unknown'
}

async function runtimeStatus(cfg) {
  const res = await apiRequest(cfg, '/api/status')
  return readBody(res, '读取隧道状态')
}

function flattenStatus(status) {
  const out = []
  if (status && typeof status === 'object' && !Array.isArray(status)) {
    for (const [type, list] of Object.entries(status)) {
      if (Array.isArray(list)) {
        for (const p of list) out.push({ type, ...(p && typeof p === 'object' ? p : {}) })
      }
    }
  }
  return out
}

/* ------------------------------------------------------------------ */
/* file backend with backup + reload + rollback                        */
/* ------------------------------------------------------------------ */

async function writeAndReload(cfg, nextContent) {
  const localPath = toLocalPath(cfg.frpcConfigPath)
  if (!localPath) throw new Error('file 模式需要先配置 frpcConfigPath(例如 E:\\tools\\frp\\frpc.toml)')
  const before = await readFile(localPath, 'utf8').catch(() => null)
  if (before === null) throw new Error(`无法读取 frpc 配置文件: ${localPath}`)
  await writeFile(`${localPath}.bak`, before, 'utf8')
  try {
    await writeFile(localPath, nextContent, 'utf8')
    const reload = await apiRequest(cfg, '/api/reload')
    await readBody(reload, 'reload 配置')
    return { ok: true }
  } catch (error) {
    try { await writeFile(localPath, before, 'utf8') } catch { /* best effort */ }
    try { await apiRequest(cfg, '/api/reload').then(r => r.text()) } catch { /* best effort */ }
    throw error
  }
}

/* ------------------------------------------------------------------ */
/* backend facade                                                      */
/* ------------------------------------------------------------------ */

async function listTunnels(cfg, mode) {
  const [status, version] = await Promise.all([runtimeStatus(cfg), frpcVersion(cfg)])
  const runtime = flattenStatus(status)
  if (mode === 'store') {
    const res = await apiRequest(cfg, '/api/store/proxies')
    const stored = await readBody(res, '读取 Store 隧道列表')
    const list = Array.isArray(stored) ? stored : (stored && Array.isArray(stored.proxies) ? stored.proxies : [])
    return { mode: 'store', frpcVersion: version, storeAvailable: true, tunnels: list, runtime }
  }
  const localPath = toLocalPath(cfg.frpcConfigPath)
  if (!localPath) throw new Error('file 模式需要先配置 frpcConfigPath')
  const content = await readFile(localPath, 'utf8').catch(() => null)
  if (content === null) throw new Error(`无法读取 frpc 配置文件: ${localPath}`)
  const parsed = listFileProxies(splitLines(content))
  return { mode: 'file', frpcVersion: version, storeAvailable: false, configPath: localPath, start: parsed.start, tunnels: parsed.proxies, runtime }
}

function assertSafeToTouch(cfg, name) {
  if ((cfg.protectedNames ?? []).includes(name)) {
    throw new Error(`拒绝操作: ${name} 是保护隧道,不能删除/覆盖。`)
  }
}

function validateProxyInput(args) {
  const name = args.name === undefined ? '' : String(args.name).trim()
  if (!name) throw new Error('name 必填')
  if (!PROXY_TYPES.includes(args.type)) throw new Error(`type 必须是 ${PROXY_TYPES.join('/')} 之一`)
  if (args.type === 'tcp' || args.type === 'udp') {
    if (args.remotePort === undefined) throw new Error(`${args.type} 类型必须提供 remotePort`)
  }
  if (args.type === 'http' || args.type === 'https') {
    const hasDomain = (Array.isArray(args.customDomains) && args.customDomains.length > 0) || (args.subdomain && String(args.subdomain).trim())
    if (!hasDomain) throw new Error(`${args.type} 类型必须提供 subdomain 或 customDomains`)
  }
  if (args.type === 'stcp' || args.type === 'xtcp') {
    if (!args.secretKey) throw new Error(`${args.type} 类型必须提供 secretKey`)
  }
  return {
    name,
    type: args.type,
    localIP: args.localIP || '127.0.0.1',
    localPort: args.localPort,
    remotePort: args.remotePort,
    subdomain: args.subdomain ? String(args.subdomain) : undefined,
    customDomains: Array.isArray(args.customDomains) ? args.customDomains : undefined,
    secretKey: args.secretKey ? String(args.secretKey) : undefined,
  }
}

async function addTunnel(cfg, mode, proxy) {
  assertSafeToTouch(cfg, proxy.name)
  if (mode === 'store') {
    const res = await apiRequest(cfg, '/api/store/proxies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(proxy),
    })
    await readBody(res, `新增隧道 ${proxy.name}`)
    return { mode: 'store', created: proxy }
  }
  const localPath = toLocalPath(cfg.frpcConfigPath)
  if (!localPath) throw new Error('file 模式需要先配置 frpcConfigPath')
  const content = await readFile(localPath, 'utf8')
  const next = addProxyToContent(content, proxy)
  await writeAndReload(cfg, next)
  return { mode: 'file', created: proxy }
}

async function removeTunnel(cfg, mode, name) {
  assertSafeToTouch(cfg, name)
  if (mode === 'store') {
    const res = await apiRequest(cfg, `/api/store/proxies/${encodeURIComponent(name)}`, { method: 'DELETE' })
    await readBody(res, `删除隧道 ${name}`)
    return { mode: 'store', removed: name }
  }
  const localPath = toLocalPath(cfg.frpcConfigPath)
  if (!localPath) throw new Error('file 模式需要先配置 frpcConfigPath')
  const content = await readFile(localPath, 'utf8')
  const next = removeProxyFromContent(content, name)
  if (next === null) throw new Error(`隧道 ${name} 不存在`)
  await writeAndReload(cfg, next)
  return { mode: 'file', removed: name }
}

/* ------------------------------------------------------------------ */
/* text rendering                                                      */
/* ------------------------------------------------------------------ */

function runtimeOf(t) {
  const s = t.status ?? t.conf?.status
  if (!s) return ''
  if (s === 'running' || s === 'start success') return '在线'
  if (s === 'error') return `错误: ${t.error ?? ''}`
  return String(s)
}

function fmtTunnel(t) {
  const name = t.name ?? t.conf?.name ?? '?'
  const type = t.type ?? t.conf?.type ?? '?'
  let local
  let remote
  if (t.local_addr) local = t.local_addr
  else local = `${t.localIP ?? t.local_ip ?? '127.0.0.1'}:${t.localPort ?? t.local_port ?? t.conf?.localPort ?? '-'}`
  if (t.remote_addr) remote = t.remote_addr
  else remote = t.remotePort ?? t.remote_port ?? t.subdomain ?? (Array.isArray(t.customDomains) ? t.customDomains.join(',') : '-')
  const rt = runtimeOf(t)
  return `- ${name}  [${type}]  local=${local}  remote=${remote}${rt ? `  (${rt})` : ''}`
}

function formatList(result) {
  const lines = [`frp 隧道 (后端=${result.mode}, frpc=${result.frpcVersion}, store=${result.storeAvailable ? '可用' : '不可用'})`]
  if (result.mode === 'file' && result.start) lines.push(`start 白名单: [${result.start.join(', ')}]`)
  lines.push('', '— 配置中的隧道 —')
  if (!result.tunnels || result.tunnels.length === 0) lines.push('(无)')
  else for (const t of result.tunnels) lines.push(fmtTunnel(t))
  lines.push('', '— 运行时状态 —')
  if (!result.runtime || result.runtime.length === 0) lines.push('(无)')
  else for (const t of result.runtime) lines.push(fmtTunnel(t))
  return lines.join('\n')
}

function text(value) {
  return [{ type: 'text', text: value }]
}

/* ------------------------------------------------------------------ */
/* plugin entry                                                        */
/* ------------------------------------------------------------------ */

export function apply(ctx, config = {}) {
  // Re-read volatile config on every call so edits made in the Settings form
  // take effect immediately without remounting the plugin.
  const getCfg = () => resolveConfig(config)

  ctx.tools.register(defineTool({
    name: 'frp_list_tunnels',
    description: '列出 frpc 上的隧道(配置 + 运行时在线状态)。只读,不修改任何配置。'
      + ' 自动探测 store/file 后端,返回后端、frpc 版本、store 是否可用、各隧道 local/remote 与在线状态。',
    parameters: {},
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    async execute() {
      const cfg = getCfg()
      const mode = await resolveMode(cfg)
      return formatList(await listTunnels(cfg, mode))
    },
  }))

  ctx.tools.register(defineTool({
    name: 'frp_add_tunnel',
    description: '新增一条 frp 隧道(秒级生效,不重启 frpc,不影响已有隧道)。'
      + ' store 后端走 API;file 后端改 frpc.toml 并热重载(带备份与失败回滚)。'
      + ' type 支持 tcp/udp/http/https/tcpmux/stcp/sudp/xtcp。',
    parameters: {
      name: { type: 'string', required: true, description: '隧道名(会被 frpc 的 user 前缀化,如 ROG.xxx)' },
      type: { type: 'string', required: true, enum: PROXY_TYPES, description: '代理类型' },
      localIP: { type: 'string', description: '本地 IP,默认 127.0.0.1' },
      localPort: { type: 'number', required: true, description: '本地端口(开发服务端口)' },
      remotePort: { type: 'number', description: '远程端口,tcp/udp 必填' },
      subdomain: { type: 'string', description: 'http/https 用的二级域名前缀' },
      customDomains: { type: 'array', items: { type: 'string' }, description: 'http/https 用的自定义域名' },
      secretKey: { type: 'string', description: 'stcp/xtcp 必填的密钥' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    async execute(args) {
      const cfg = getCfg()
      const proxy = validateProxyInput(args)
      const mode = await resolveMode(cfg)
      await addTunnel(cfg, mode, proxy)
      return `已新增隧道 ${proxy.name} (后端=${mode})\n${JSON.stringify(proxy, null, 2)}`
    },
  }))

  ctx.tools.register(defineTool({
    name: 'frp_remove_tunnel',
    description: '删除一条 frp 隧道。受保护隧道(默认 dsh-web/rdp-tcp/magpie)会被拒绝删除。'
      + ' store 后端走 API;file 后端改 frpc.toml 并热重载(带备份与失败回滚)。',
    parameters: {
      name: { type: 'string', required: true, description: '要删除的隧道名' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    async execute(args) {
      const cfg = getCfg()
      const name = String(args.name || '').trim()
      if (!name) throw new Error('name 必填')
      const mode = await resolveMode(cfg)
      await removeTunnel(cfg, mode, name)
      return `已删除隧道 ${name} (后端=${mode})`
    },
  }))

  // Settings-page helper: detect the current tunnels using the form values the
  // user just typed, so the page can prefill `protectedNames`.
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: '/frp-manager/detect',
      handler: async (req, res) => {
        const readJson = async (request) => {
          const chunks = []
          for await (const chunk of request) chunks.push(chunk)
          return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
        }
        const replyJson = (status, body) => {
          res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
          res.end(JSON.stringify(body))
        }
        try {
          const body = await readJson(req)
          const current = getCfg()
          const cfg = resolveConfig({
            mode: body.mode !== undefined && body.mode !== '' ? body.mode : current.mode,
            frpcAdminUrl: body.frpcAdminUrl || current.frpcAdminUrl,
            adminUser: body.adminUser ?? current.adminUser,
            adminPassword: body.adminPassword ?? current.adminPassword,
            frpcConfigPath: body.frpcConfigPath || current.frpcConfigPath,
            protectedNames: current.protectedNames,
            requestTimeoutMs: current.requestTimeoutMs,
          })
          const mode = await resolveMode(cfg)
          const result = await listTunnels(cfg, mode)
          const names = (result.tunnels ?? []).map(t => t.name).filter(Boolean)
          replyJson(200, { ok: true, mode, frpcVersion: result.frpcVersion, names })
        } catch (error) {
          replyJson(200, { ok: false, message: String(error?.message ?? error) })
        }
      },
    }), 'frp-manager: detect route')
  })
}
