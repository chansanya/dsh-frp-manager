#!/usr/bin/env node
/**
 * frp-manage MCP server (stdio): exposes frp tunnel management as MCP tools.
 * Run it with `node src/index.js`; each MCP client config supplies the machine's
 * own frpc facts via environment variables (see frp.js header).
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import {
  addTunnel,
  listTunnels,
  removeTunnel,
  resolveConfig,
  validateProxyInput,
} from './frp.js'

const PROXY_TYPES = ['tcp', 'udp', 'http', 'https', 'tcpmux', 'stcp', 'sudp', 'xtcp']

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

const server = new McpServer({ name: 'frp-manage', version: '0.1.0' })

server.registerTool('frp_list_tunnels', {
  title: 'List frp tunnels',
  description: '列出 frpc 上的隧道(配置 + 运行时在线状态)。只读,不修改任何配置。自动探测 store/file 后端。',
  inputSchema: {},
}, async () => {
  const cfg = resolveConfig()
  const result = await listTunnels(cfg)
  return { content: [{ type: 'text', text: formatList(result) }] }
})

server.registerTool('frp_add_tunnel', {
  title: 'Add frp tunnel',
  description: '新增一条 frp 隧道(秒级生效,不重启 frpc,不影响已有隧道)。store 走 API;file 改配置+热重载(带备份与回滚)。',
  inputSchema: {
    name: z.string().describe('隧道名(会被 frpc 的 user 前缀化)'),
    type: z.enum(PROXY_TYPES).describe('代理类型'),
    localIP: z.string().optional().describe('本地 IP,默认 127.0.0.1'),
    localPort: z.number().describe('本地端口(开发服务端口)'),
    remotePort: z.number().optional().describe('远程端口,tcp/udp 必填'),
    subdomain: z.string().optional().describe('http/https 二级域名前缀'),
    customDomains: z.array(z.string()).optional().describe('http/https 自定义域名'),
    secretKey: z.string().optional().describe('stcp/xtcp 密钥'),
  },
}, async (args) => {
  const cfg = resolveConfig()
  const proxy = validateProxyInput(args)
  const result = await addTunnel(cfg, proxy)
  return { content: [{ type: 'text', text: `已新增隧道 ${proxy.name} (后端=${result.mode})\n${JSON.stringify(proxy, null, 2)}` }] }
})

server.registerTool('frp_remove_tunnel', {
  title: 'Remove frp tunnel',
  description: '删除一条 frp 隧道。受保护隧道(默认 dsh-web/rdp-tcp/magpie)会被拒绝删除。',
  inputSchema: {
    name: z.string().describe('要删除的隧道名'),
  },
}, async (args) => {
  const cfg = resolveConfig()
  const result = await removeTunnel(cfg, args.name)
  return { content: [{ type: 'text', text: `已删除隧道 ${args.name} (后端=${result.mode})` }] }
})

const transport = new StdioServerTransport()
await server.connect(transport)
