# 配置详解

插件的所有配置都在 **Settings → FRP 隧道管理** 页里编辑,保存即热生效(字段为 volatile,无需重启)。

## 字段说明

| 字段 | 默认值 | 说明 |
|---|---|---|
| `mode` | `auto` | `auto` 自动探测 store/file;也可手动指定 |
| `frpcAdminUrl` | `http://127.0.0.1:7400` | frpc admin API 地址 |
| `adminUser` | `admin` | 对应 `webServer.user` |
| `adminPassword` | 空 | 对应 `webServer.password` |
| `frpcConfigPath` | 空 | 仅 file 后端;Windows 路径,如 `E:\tools\frp\frpc.toml` |
| `protectedNames` | `dsh-web, rdp-tcp, magpie` | 禁止删除/覆盖的隧道名 |
| `requestTimeoutMs` | `10000` | 请求 frpc 的超时 |

## 检测按钮

`protectedNames` 下方的 **「检测现有隧道并填充保护名单」** 按钮:

1. 用当前表单填的地址/账号/密码/路径去连 frpc(不用先保存);
2. 列出所有现有隧道,自动填入 `protectedNames`;
3. 你按需删减,再点「保存配置」。

它是只读的,不修改任何东西。

## WSL / Windows

frpc 跑在 Windows 宿主机、开发服务跑在 WSL 时:

- `frpcConfigPath` 填 Windows 路径,插件在 WSL 里自动转成 `/mnt/e/...`;
- `frpcAdminUrl` 从 WSL 访问 Windows 的 7400:
  - 开 `.wslconfig` 的 `networkingMode=mirrored` → 用 `127.0.0.1`;
  - 保持 NAT → 用宿主机网关 IP(如 `http://172.31.16.1:7400`)。

纯 Windows 环境直接用 `127.0.0.1`,无需任何转换。
