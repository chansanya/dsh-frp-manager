/**
 * Pure, dependency-free frpc.toml helpers (line-based editing preserves
 * comments) plus environment helpers. Kept separate so they can be unit-tested
 * directly and reused by the Host plugin.
 */

import { existsSync } from 'node:fs'

export function isWsl() {
  if (process.platform !== 'linux') return false
  if (process.env.WSL_DISTRO_NAME) return true
  try {
    return existsSync('/mnt/c/Windows')
  } catch {
    return false
  }
}

/** Translate a Windows path (E:\tools\frp\frpc.toml) to its WSL mount. */
export function toLocalPath(winPath) {
  if (!winPath) return ''
  if (!isWsl()) return String(winPath)
  const m = String(winPath).match(/^([A-Za-z]):[\\/](.*)$/)
  if (!m) return String(winPath)
  return `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, '/')}`
}

export function splitLines(content) {
  return String(content).replace(/\r\n/g, '\n').split('\n')
}

export function joinLines(lines) {
  return lines.join('\n')
}

/** Extract `key = "value"` / `key = value` / `key = [...]` from simple lines. */
export function parseKeyValue(line) {
  const m = line.match(/^\s*([A-Za-z0-9_.]+)\s*=\s*(.+?)\s*(?:#.*)?$/)
  if (!m) return null
  const key = m[1]
  let value = m[2].trim()
  if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1)
  return { key, value }
}

/** Locate a [[proxies]] block by name; returns [startLine, endLineExclusive). */
export function findProxyBlock(lines, name) {
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*\[\[proxies\]\]\s*$/.test(lines[i])) continue
    let j = i + 1
    while (j < lines.length && !/^\s*\[/.test(lines[j])) {
      const kv = parseKeyValue(lines[j])
      if (kv && kv.key === 'name' && kv.value === name) {
        let end = j + 1
        while (end < lines.length && !/^\s*\[/.test(lines[end])) end++
        return { start: i, end }
      }
      j++
    }
  }
  return null
}

/** Parse start = [...] into a name array; returns { lineIndex, names } or null. */
export function parseStart(lines) {
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*start\s*=\s*\[([^\]]*)\]/)
    if (m) {
      return {
        lineIndex: i,
        names: m[1].split(',').map(s => s.trim().replace(/^"|"$/g, '')).filter(Boolean),
      }
    }
  }
  return null
}

export function updateStart(lines, { add, remove }) {
  const start = parseStart(lines)
  if (!start) return lines
  let names = start.names
  if (add && !names.includes(add)) names = [...names, add]
  if (remove) names = names.filter(n => n !== remove)
  lines[start.lineIndex] = `start = [${names.map(n => `"${n}"`).join(',')}]`
  return lines
}

/** Extract a proxy descriptor from one [[proxies]] block. */
export function parseProxyBlock(lines, range) {
  const proxy = {}
  for (let i = range.start; i < range.end; i++) {
    const kv = parseKeyValue(lines[i])
    if (!kv) continue
    if (kv.key === 'localPort' || kv.key === 'remotePort') proxy[kv.key] = Number(kv.value)
    else if (kv.key === 'customDomains') {
      proxy.customDomains = kv.value.replace(/^\[|\]$/g, '').split(',').map(s => s.trim().replace(/^"|"$/g, '')).filter(Boolean)
    } else proxy[kv.key] = kv.value
  }
  return proxy
}

export function listFileProxies(lines) {
  const proxies = []
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*\[\[proxies\]\]\s*$/.test(lines[i])) continue
    let end = i + 1
    while (end < lines.length && !/^\s*\[/.test(lines[end])) end++
    const proxy = parseProxyBlock(lines, { start: i, end })
    if (proxy.name) proxies.push(proxy)
    i = end - 1
  }
  const start = parseStart(lines)
  return { proxies, start: start ? start.names : null }
}

export function renderProxyBlock(p) {
  const lines = ['[[proxies]]', `name = "${p.name}"`, `type = "${p.type}"`]
  if (p.localIP) lines.push(`localIP = "${p.localIP}"`)
  if (p.localPort !== undefined && p.localPort !== null) lines.push(`localPort = ${p.localPort}`)
  if (p.remotePort !== undefined && p.remotePort !== null) lines.push(`remotePort = ${p.remotePort}`)
  if (p.subdomain) lines.push(`subdomain = "${p.subdomain}"`)
  if (Array.isArray(p.customDomains) && p.customDomains.length > 0) {
    lines.push(`customDomains = [${p.customDomains.map(d => `"${d}"`).join(',')}]`)
  }
  if (p.secretKey) lines.push(`secretKey = "${p.secretKey}"`)
  return lines.join('\n')
}

/** Add a proxy block + start entry; returns new content. */
export function addProxyToContent(content, proxy) {
  const lines = splitLines(content)
  if (findProxyBlock(lines, proxy.name)) throw new Error(`隧道 ${proxy.name} 已存在`)
  const out = [...lines]
  while (out.length && out[out.length - 1].trim() === '') out.pop()
  out.push('', renderProxyBlock(proxy))
  return joinLines(updateStart(out, { add: proxy.name }))
}

/** Remove a proxy block + start entry; returns new content or null if absent. */
export function removeProxyFromContent(content, name) {
  const lines = splitLines(content)
  const range = findProxyBlock(lines, name)
  if (!range) return null
  const before = lines.slice(0, range.start)
  const after = lines.slice(range.end)
  while (before.length && before[before.length - 1].trim() === '') before.pop()
  // Drop the section-header comment(s) directly above the removed block too.
  while (before.length && before[before.length - 1].trim().startsWith('#')) before.pop()
  while (before.length && before[before.length - 1].trim() === '') before.pop()
  while (after.length && after[0].trim() === '') after.shift()
  const out = after.length > 0 ? [...before, '', ...after] : [...before]
  return joinLines(updateStart(out, { remove: name }))
}
