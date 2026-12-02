# MCP server

仓库里的 `mcp/` 是一个独立的 **MCP server**(npm 包 `frp-manage-mcp`),把同样的隧道管理能力
暴露给任何 MCP 客户端(Claude Code、Cursor、Codex、DSH …)。

## 安装

发布后直接 `npx` 拉起,无需 clone:

```bash
npx -y frp-manage-mcp
```

## 工具

| 工具 | 说明 |
|---|---|
| `frp_list_tunnels` | 列出隧道(配置 + 运行时在线状态),只读 |
| `frp_add_tunnel` | 新增隧道,秒级生效,不重启 frpc |
| `frp_remove_tunnel` | 删除隧道(受保护名单拦截) |

## 配置(env,每台机器各自填)

| 变量 | 默认 | 说明 |
|---|---|---|
| `FRPC_ADMIN_URL` | `http://127.0.0.1:7400` | frpc admin API 地址 |
| `FRPC_ADMIN_USER` | `admin` | `webServer.user` |
| `FRPC_ADMIN_PASSWORD` | 空 | `webServer.password` |
| `FRPC_CONFIG_PATH` | 空 | 仅 file 后端;Windows 路径如 `E:\tools\frp\frpc.toml` |
| `FRPC_MODE` | `auto` | `auto` / `store` / `file` |
| `FRPC_PROTECTED_NAMES` | `dsh-web,rdp-tcp,magpie` | 逗号分隔,禁止删除 |

## 接入示例

Claude Code(`.mcp.json`):

```json
{
  "mcpServers": {
    "frp-manage": {
      "command": "npx",
      "args": ["-y", "frp-manage-mcp"],
      "env": {
        "FRPC_ADMIN_URL": "http://127.0.0.1:7400",
        "FRPC_ADMIN_USER": "admin",
        "FRPC_ADMIN_PASSWORD": "…",
        "FRPC_CONFIG_PATH": "E:\\tools\\frp\\frpc.toml"
      }
    }
  }
}
```

DSH 走 `dsh-mcp-client`(见 [mcp/README.md](../../mcp/README.md))。

## 每台机器填什么

| 机器类型 | `FRPC_ADMIN_URL` | `FRPC_CONFIG_PATH` |
|---|---|---|
| 纯 Windows | `http://127.0.0.1:7400` | `C:\tools\frp\frpc.toml` |
| Windows + WSL | `http://<网关IP>:7400`(或 mirrored 用 127.0.0.1) | `E:\tools\frp\frpc.toml`(自动转 `/mnt/e/...`) |
