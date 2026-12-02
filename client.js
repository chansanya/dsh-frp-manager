window.__ModuleLoader__.load({
  id: 'dsh-frp-manager',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useState } = React

    const NS = 'frp-manager'

    const inputStyle = {
      width: '100%',
      boxSizing: 'border-box',
      padding: '8px 10px',
      borderRadius: '6px',
      border: '1px solid var(--dsw-alias-border, #3a3a3a)',
      background: 'var(--dsw-alias-bg-input, transparent)',
      color: 'var(--dsw-alias-fg, inherit)',
      fontSize: '13px',
    }
    const labelStyle = { display: 'block', marginBottom: '4px', fontSize: '12px', opacity: 0.8 }
    const groupStyle = { marginBottom: '14px' }
    const btnStyle = {
      padding: '8px 16px',
      borderRadius: '6px',
      border: 'none',
      background: 'var(--dsw-alias-accent, #247bbf)',
      color: '#fff',
      fontSize: '13px',
      cursor: 'pointer',
    }
    const hintStyle = { fontSize: '12px', opacity: 0.6, marginTop: '4px' }

    function Field({ label, hint: hintText, children }) {
      return h('div', { style: groupStyle },
        h('label', { style: labelStyle }, label),
        children,
        hintText ? h('div', { style: hintStyle }, hintText) : null,
      )
    }

    function parseList(text) {
      return String(text || '').split(',').map(s => s.trim()).filter(Boolean)
    }

    function FrpManagerPage({ remoteSettings }) {
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState(null)
      const [values, setValues] = useState(null)
      const [revision, setRevision] = useState(undefined)
      const [saving, setSaving] = useState(false)
      const [saved, setSaved] = useState(false)
      const [detecting, setDetecting] = useState(false)
      const [detectMsg, setDetectMsg] = useState(null)

      async function load() {
        setLoading(true)
        setError(null)
        try {
          const res = await remoteSettings.describe()
          if (!res.ok) {
            setError(res.error?.message ?? '读取配置失败')
            setLoading(false)
            return
          }
          const ns = res.value.namespaces.find(n => n.ns === NS)
          if (!ns) {
            setError('未找到 frp-manager 配置,插件可能未激活')
            setLoading(false)
            return
          }
          const v = ns.value || {}
          setValues({
            mode: v.mode ?? 'auto',
            frpcAdminUrl: v.frpcAdminUrl ?? 'http://127.0.0.1:7400',
            adminUser: v.adminUser ?? 'admin',
            adminPassword: v.adminPassword ?? '',
            frpcConfigPath: v.frpcConfigPath ?? '',
            protectedNames: Array.isArray(v.protectedNames) ? v.protectedNames.join(', ') : '',
          })
          setRevision(ns.revision)
          setLoading(false)
        } catch (e) {
          setError(String(e?.message ?? e))
          setLoading(false)
        }
      }

      useEffect(() => { void load() }, [])

      function set(key, value) {
        setValues(prev => ({ ...prev, [key]: value }))
      }

      async function detect() {
        setDetecting(true)
        setDetectMsg(null)
        try {
          const res = await fetch('/frp-manager/detect', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              mode: values.mode,
              frpcAdminUrl: values.frpcAdminUrl,
              adminUser: values.adminUser,
              adminPassword: values.adminPassword,
              frpcConfigPath: values.frpcConfigPath,
            }),
          })
          const data = await res.json().catch(() => ({}))
          if (!data.ok) {
            setDetectMsg({ kind: 'error', text: data.message ?? '检测失败' })
          } else {
            set('protectedNames', (data.names || []).join(', '))
            setDetectMsg({ kind: 'ok', text: `检测成功(后端=${data.mode}, frpc=${data.frpcVersion}),已填入 ${(data.names || []).length} 条保护名单` })
          }
        } catch (e) {
          setDetectMsg({ kind: 'error', text: String(e?.message ?? e) })
        } finally {
          setDetecting(false)
        }
      }

      async function save() {
        setSaving(true)
        setError(null)
        setSaved(false)
        try {
          const patch = {
            mode: values.mode,
            frpcAdminUrl: values.frpcAdminUrl,
            adminUser: values.adminUser,
            adminPassword: values.adminPassword,
            frpcConfigPath: values.frpcConfigPath,
            protectedNames: parseList(values.protectedNames),
          }
          const res = await remoteSettings.update(NS, patch, revision)
          if (!res.ok) {
            setError(res.error?.message ?? '保存失败')
            setSaving(false)
            return
          }
          const view = res.value
          const v = view.value || {}
          setValues({
            mode: v.mode ?? 'auto',
            frpcAdminUrl: v.frpcAdminUrl ?? 'http://127.0.0.1:7400',
            adminUser: v.adminUser ?? 'admin',
            adminPassword: v.adminPassword ?? '',
            frpcConfigPath: v.frpcConfigPath ?? '',
            protectedNames: Array.isArray(v.protectedNames) ? v.protectedNames.join(', ') : '',
          })
          setRevision(view.revision)
          setSaving(false)
          setSaved(true)
          setTimeout(() => setSaved(false), 2500)
        } catch (e) {
          setError(String(e?.message ?? e))
          setSaving(false)
        }
      }

      if (loading) {
        return h('div', { style: { padding: '16px', opacity: 0.7 } }, '加载配置…')
      }
      if (error && !values) {
        return h('div', { style: { padding: '16px' } },
          h('div', { style: { color: 'var(--dsw-alias-danger, #e5484d)' } }, error),
          h('button', { style: { ...btnStyle, marginTop: '12px' }, onClick: load }, '重试'),
        )
      }

      const v = values || {}
      return h('div', { style: { padding: '16px', maxWidth: '560px' } },
        h('p', { style: { margin: '0 0 16px', fontSize: '13px', opacity: 0.8 } },
          '配置 frpc 的 admin API 地址与账号,保存后即可在对话里对 agent 说「列出 frp 隧道 / 加一条隧道 / 删隧道」。'),
        error ? h('div', { style: { color: 'var(--dsw-alias-danger, #e5484d)', marginBottom: '12px', fontSize: '13px' } }, error) : null,
        saved ? h('div', { style: { color: 'var(--dsw-alias-success, #30a46c)', marginBottom: '12px', fontSize: '13px' } }, '已保存') : null,

        h(Field, { label: '后端模式 (mode)' },
          h('select', {
            style: inputStyle,
            value: v.mode,
            onChange: e => set('mode', e.target.value),
          },
            h('option', { value: 'auto' }, 'auto — 自动探测 store/file(推荐)'),
            h('option', { value: 'store' }, 'store — frpc ≥ 0.68'),
            h('option', { value: 'file' }, 'file — frpc 0.52~0.67 改配置+热重载'),
          )),

        h(Field, { label: 'frpcAdminUrl', hint: 'frpc 管理接口地址。纯 Windows 用 http://127.0.0.1:7400;WSL 用宿主机网关 IP(如 http://172.31.16.1:7400)或开 mirrored 后用 127.0.0.1。' },
          h('input', { style: inputStyle, type: 'text', value: v.frpcAdminUrl, onChange: e => set('frpcAdminUrl', e.target.value) })),

        h(Field, { label: 'adminUser' },
          h('input', { style: inputStyle, type: 'text', value: v.adminUser, onChange: e => set('adminUser', e.target.value) })),

        h(Field, { label: 'adminPassword', hint: '对应 frpc.toml 里 webServer.password。' },
          h('input', { style: inputStyle, type: 'password', value: v.adminPassword, onChange: e => set('adminPassword', e.target.value) })),

        h(Field, { label: 'frpcConfigPath', hint: '仅 file 后端需要。填 Windows 路径,如 E:\\tools\\frp\\frpc.toml(WSL 里会自动转成 /mnt/e/...)。' },
          h('input', { style: inputStyle, type: 'text', value: v.frpcConfigPath, onChange: e => set('frpcConfigPath', e.target.value) })),

        h(Field, { label: 'protectedNames', hint: '逗号分隔。这些隧道禁止删除/覆盖(保护远程控制隧道)。可点下方按钮自动检测现有隧道并填充。' },
          h('input', { style: inputStyle, type: 'text', value: v.protectedNames, onChange: e => set('protectedNames', e.target.value) })),

        h('div', { style: { marginBottom: '14px' } },
          h('button', { type: 'button', style: { ...btnStyle, background: 'var(--dsw-alias-bg-hover, #333)' }, onClick: detect, disabled: detecting },
            detecting ? '检测中…' : '检测现有隧道并填充保护名单'),
          detectMsg ? h('div', {
            style: {
              marginTop: '6px',
              fontSize: '12px',
              color: detectMsg.kind === 'ok' ? 'var(--dsw-alias-success, #30a46c)' : 'var(--dsw-alias-danger, #e5484d)',
            },
          }, detectMsg.text) : null,
        ),

        h('div', { style: { display: 'flex', gap: '10px', alignItems: 'center' } },
          h('button', { style: btnStyle, onClick: save, disabled: saving }, saving ? '保存中…' : '保存配置'),
        ),
      )
    }

    return {
      inject: ['slots', 'remote', 'remote.settings'],
      apply(ctx) {
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'frp-manager',
          order: 85,
          label: 'FRP 隧道管理',
          inject: () => ({ remoteSettings: ctx.remote.settings }),
        }, FrpManagerPage))
      },
    }
  },
})
