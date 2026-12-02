# frp-manage MCP server

一个 **stdio MCP server**,把 frp 隧道管理暴露成标准 MCP 工具,任何 MCP 客户端
(DSH、Claude Code、Cursor、Codex …)都能连。

复用仓库根目录的 `lib/toml.js`(行级编辑 `frpc.toml`),双后端自动探测:
- `store`(frpc ≥ 0.68):纯 HTTP API;
- `file`(frpc 0.52~0.67):改配置 + `/api/reload` 热重载(带备份与回滚)。

## 暴露的工具

| 工具 | 说明 |
|---|---|
| `frp_list_tunnels` | 列出隧道(配置 + 运行时在线状态),只读 |
| `frp_add_tunnel` | 新增隧道,秒级生效,不重启 frpc |
| `frp_remove_tunnel` | 删除隧道(受保护名单拦截) |

## 配置(环境变量,每台机器各自填)

frp 信息因机器而异,所以通过 MCP 客户端的 `env` 传入,不用改代码:

| 变量 | 默认 | 说明 |
|---|---|---|
| `FRPC_ADMIN_URL` | `http://127.0.0.1:7400` | frpc admin API 地址 |
| `FRPC_ADMIN_USER` | `admin` | `webServer.user` |
| `FRPC_ADMIN_PASSWORD` | 空 | `webServer.password` |
| `FRPC_CONFIG_PATH` | 空 | 仅 file 后端;Windows 路径如 `E:\tools\frp\frpc.toml` |
| `FRPC_MODE` | `auto` | `auto` / `store` / `file` |
| `FRPC_PROTECTED_NAMES` | `dsh-web,rdp-tcp,magpie` | 逗号分隔,禁止删除 |
| `FRPC_TIMEOUT_MS` | `10000` | 请求超时 |

## 手动测试

```bash
cd mcp
npm install
FRPC_ADMIN_URL="http://172.31.16.1:7400" \
FRPC_ADMIN_USER="admin" \
FRPC_ADMIN_PASSWORD="…" \
FRPC_CONFIG_PATH='E:\tools\frp\frpc.toml' \
node src/index.js
```

## 接入 DSH(dsh-mcp-client)

在 profile 的 `cordis.patch.yml` 加一段(和现有 magpie-mcp-* 同款):

```yaml
- insert:
    - id: frp-manage-mcp
      name: "@deepseek-ai/dsh-mcp-client"
      config:
        serverName: "frp-manage"
        transport: "stdio"
        command: "node"
        args: [ "/path/to/dsh-frp-manager/mcp/src/index.js" ]
        env:
          FRPC_ADMIN_URL: "http://172.31.16.1:7400"
          FRPC_ADMIN_USER: "admin"
          FRPC_ADMIN_PASSWORD: "…"
          FRPC_CONFIG_PATH: "E:\\tools\\frp\\frpc.toml"
```

## 接入 Claude Code(`.mcp.json`)

```json
{
  "mcpServers": {
    "frp-manage": {
      "command": "node",
      "args": ["/path/to/dsh-frp-manager/mcp/src/index.js"],
      "env": {
        "FRPC_ADMIN_URL": "http://172.31.16.1:7400",
        "FRPC_ADMIN_USER": "admin",
        "FRPC_ADMIN_PASSWORD": "…",
        "FRPC_CONFIG_PATH": "E:\\tools\\frp\\frpc.toml"
      }
    }
  }
}
```

> WSL 里 `FRPC_ADMIN_URL` 用宿主机网关 IP(如 `172.31.16.1`)或开 `networkingMode=mirrored` 后用 `127.0.0.1`;纯 Windows 用 `127.0.0.1`。
