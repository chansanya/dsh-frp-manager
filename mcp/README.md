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

## 其他机器接入

三步:**clone → npm install → 在 MCP 客户端填本机的 env**。

```bash
git clone https://github.com/chansanya/dsh-frp-manager.git
cd dsh-frp-manager/mcp
npm install
```

然后按上面的「接入 DSH」或「接入 Claude Code」配置,把 `env` 填成**这台机器自己**的值:

| 机器类型 | `FRPC_ADMIN_URL` | `FRPC_CONFIG_PATH` |
|---|---|---|
| 纯 Windows | `http://127.0.0.1:7400` | `C:\tools\frp\frpc.toml` |
| Windows + WSL(MCP 跑在 WSL) | `http://<宿主机网关IP>:7400`(或 mirrored 后 `127.0.0.1`) | `E:\tools\frp\frpc.toml`(自动转 `/mnt/e/...`) |

关键点:

1. MCP server 要跑在能连到 frpc 管理接口的地方(纯 Windows 在 Windows 上跑,WSL 在 WSL 里跑);
2. `lib/toml.js` 的 `isWsl()`/`toLocalPath()` 会自动判断环境并做路径转换,同一套代码两种机器通用;
3. 代码不用改,唯一变的是每台机器 MCP 配置里的 `env` 那几行。
