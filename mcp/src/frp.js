/**
 * frp backend for the MCP server: list / add / remove frpc tunnels without
 * restarting frpc. Reuses the shared line-based TOML editor from the repo root.
 *
 * Configuration is read from environment variables so each machine's MCP
 * client config can carry its own frpc facts:
 *   FRPC_ADMIN_URL        default http://127.0.0.1:7400
 *   FRPC_ADMIN_USER       default admin
 *   FRPC_ADMIN_PASSWORD   default (empty)
 *   FRPC_CONFIG_PATH      file backend only, e.g. E:\tools\frp\frpc.toml
 *   FRPC_MODE             auto | store | file   (default auto)
 *   FRPC_PROTECTED_NAMES  comma list, default dsh-web,rdp-tcp,magpie
 *   FRPC_TIMEOUT_MS       default 10000
 */

import { readFile, writeFile } from 'node:fs/promises'
import {
  addProxyToContent,
  listFileProxies,
  removeProxyFromContent,
  splitLines,
  toLocalPath,
} from '../../lib/toml.js'

const PROXY_TYPES = ['tcp', 'udp', 'http', 'https', 'tcpmux', 'stcp', 'sudp', 'xtcp']

export function resolveConfig(env = process.env) {
  const protectedNames = (env.FRPC_PROTECTED_NAMES || 'dsh-web,rdp-tcp,magpie')
    .split(',').map(s => s.trim()).filter(Boolean)
  return {
    mode: ['auto', 'store', 'file'].includes(env.FRPC_MODE) ? env.FRPC_MODE : 'auto',
    frpcAdminUrl: env.FRPC_ADMIN_URL || 'http://127.0.0.1:7400',
    adminUser: env.FRPC_ADMIN_USER ?? 'admin',
    adminPassword: env.FRPC_ADMIN_PASSWORD ?? '',
    frpcConfigPath: env.FRPC_CONFIG_PATH || '',
    protectedNames,
    requestTimeoutMs: Number(env.FRPC_TIMEOUT_MS) > 0 ? Number(env.FRPC_TIMEOUT_MS) : 10000,
  }
}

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

export async function resolveMode(cfg) {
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

export async function listTunnels(cfg, mode = resolveMode(cfg)) {
  const resolved = mode instanceof Promise ? await mode : mode
  const [status, version] = await Promise.all([runtimeStatus(cfg), frpcVersion(cfg)])
  const runtime = flattenStatus(status)
  if (resolved === 'store') {
    const res = await apiRequest(cfg, '/api/store/proxies')
    const stored = await readBody(res, '读取 Store 隧道列表')
    const tunnels = Array.isArray(stored) ? stored : (stored && Array.isArray(stored.proxies) ? stored.proxies : [])
    return { mode: 'store', frpcVersion: version, storeAvailable: true, tunnels, runtime }
  }
  const localPath = toLocalPath(cfg.frpcConfigPath)
  if (!localPath) throw new Error('file 后端需要先设置 FRPC_CONFIG_PATH(例如 E:\\tools\\frp\\frpc.toml)')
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

export function validateProxyInput(args) {
  const name = String(args.name || '').trim()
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

async function writeAndReload(cfg, nextContent) {
  const localPath = toLocalPath(cfg.frpcConfigPath)
  if (!localPath) throw new Error('file 后端需要先设置 FRPC_CONFIG_PATH')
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

export async function addTunnel(cfg, proxy) {
  assertSafeToTouch(cfg, proxy.name)
  const mode = await resolveMode(cfg)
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
  if (!localPath) throw new Error('file 后端需要先设置 FRPC_CONFIG_PATH')
  const content = await readFile(localPath, 'utf8')
  const next = addProxyToContent(content, proxy)
  await writeAndReload(cfg, next)
  return { mode: 'file', created: proxy }
}

export async function removeTunnel(cfg, name) {
  assertSafeToTouch(cfg, name)
  const mode = await resolveMode(cfg)
  if (mode === 'store') {
    const res = await apiRequest(cfg, `/api/store/proxies/${encodeURIComponent(name)}`, { method: 'DELETE' })
    await readBody(res, `删除隧道 ${name}`)
    return { mode: 'store', removed: name }
  }
  const localPath = toLocalPath(cfg.frpcConfigPath)
  if (!localPath) throw new Error('file 后端需要先设置 FRPC_CONFIG_PATH')
  const content = await readFile(localPath, 'utf8')
  const next = removeProxyFromContent(content, name)
  if (next === null) throw new Error(`隧道 ${name} 不存在`)
  await writeAndReload(cfg, next)
  return { mode: 'file', removed: name }
}
