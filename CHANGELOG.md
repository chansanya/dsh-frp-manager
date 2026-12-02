# Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.0.0/),版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## v0.1.0 (2026-12-02)

首个正式版本。

### 新增

- **DSH 插件**
  - 三个 agent 工具:`frp_list_tunnels` / `frp_add_tunnel` / `frp_remove_tunnel`
  - 双后端自动探测:store(frpc ≥ 0.68)/ file(frpc 0.52~0.67)
  - 设置页「FRP 隧道管理」+ 一键检测现有隧道填充保护名单
  - 保护名单、写入前备份、失败自动回滚
- **MCP server**(`mcp/` 模块)
  - 跨框架接入,暴露同名三个 MCP 工具
  - 复用根目录 `lib/toml.js`,每台机器通过 env 配置各自的 frpc 信息
- **文档与工程**
  - VuePress 文档站 + GitHub Actions 自动部署(无 gh-pages 分支)
  - npm OIDC 信任发布工作流(无需 token)
