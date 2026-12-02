import { viteBundler } from '@vuepress/bundler-vite'
import { defaultTheme } from '@vuepress/theme-default'
import { defineUserConfig } from 'vuepress'

export default defineUserConfig({
  base: '/dsh-frp-manager/',

  lang: 'zh-CN',
  title: 'dsh-frp-manager',
  description: '让 DeepSeek Harness 的 AI agent 在不重启 frpc 的前提下动态增删 frp 隧道',

  bundler: viteBundler(),

  theme: defaultTheme({
    repo: 'chansanya/dsh-frp-manager',
    docsDir: 'docs',
    navbar: [
      { text: '首页', link: '/' },
      { text: '指南', link: '/guide/' },
    ],
    sidebar: {
      '/guide/': [
        {
          text: '指南',
          children: [
            '/guide/README.md',
            '/guide/configuration.md',
            '/guide/architecture.md',
            '/guide/mcp.md',
          ],
        },
      ],
    },
  }),
})
