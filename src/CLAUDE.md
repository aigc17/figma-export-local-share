# src/
> L2 | 父级: ../CLAUDE.md

成员清单
App.tsx: 本地下载控制台编排层；启动自动复验网页登录、Token 与缓存归属；账号配对成功后自动进入工作台，清单为空/过期时自动拉取文件；空间目录末尾合成「个人空间」（草稿+共享的归属）；Chrome 登录成功后记忆账号；把下载 API 是否成功返回给工作台作为选择状态提交边界
main.tsx: React 应用入口，在 ThemeProvider 内挂载根组件并继承全局样式
index.css: TailwindCSS v4 入口与 Figma Pricing 派生的亮/暗主题令牌，以根节点 class 隔离主题，并用黑色主操作、中性色骨架和克制状态语义约束全局视觉
components/: shadcn 原语、全局主题状态、安全清理入口、单页接入门禁与本地下载工作台
lib/: API 客户端、类型、展示语义、本机已存账号记忆与通用工具

[PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
