# 架构与原理

## 整体结构:两个半

一个 DSH 插件分**宿主半(Host)**和**客户端半(Client)**:

```
dsh-frp-manager/
├─ index.js        ← 宿主半:跑在 DSH 进程,注册工具、读写 frpc
├─ client.js       ← 客户端半:跑在浏览器,画「FRP 隧道管理」设置页
├─ lib/toml.js     ← 纯函数:行级编辑 frpc.toml
├─ package.json    ← bundle + client 依赖声明
└─ cordis.patch.yml ← 插件条目
```

- 客户端半负责"人看的界面":填配置、检测隧道。
- 宿主半负责"agent 用的工具":`frp_list_tunnels` / `frp_add_tunnel` / `frp_remove_tunnel`。

## 两个后端

| | file 后端 | store 后端 |
|---|---|---|
| frpc 版本 | 0.52 ~ 0.67 | ≥ 0.68 |
| 加/删隧道 | 改 `frpc.toml` + `/api/reload` | `POST/DELETE /api/store/proxies` |
| 碰不碰文件 | 碰(带备份+回滚) | 不碰 |

`mode=auto` 时,插件探一次 `GET /api/store/proxies`:200 → store,404 → file。

## file 后端的增删流程

```
validateProxyInput()  → 校验 type/端口/域名/密钥必填项
assertSafeToTouch()   → protectedNames 里的一律拒绝
addProxyToContent() / removeProxyFromContent()
                      → 行级增删 [[proxies]] 块 + 同步 start 白名单,保留注释
writeAndReload():
   备份 .bak → 写回 → GET /api/reload 热重载 → 失败回滚
```

## 安全设计

- **保护名单**:`dsh-web` 等不可删除,防误删控制隧道;
- **热重载不重启**:只应用差异,未修改的隧道不断;
- **备份 + 回滚**:写文件前存 `.bak`,reload 失败自动还原;
- **只增删、不原地改**:frp 的 reload 行为是"新增/删除块不断旧连接,原地改会断"。
