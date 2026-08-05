# Figma Export Local - 可视化的 Figma 文件本地下载客户端
Node.js 20.18+ + Express 5 + Playwright 1.60 + React 19 + Vite 6 + TailwindCSS 4

> 本仓库只做本地下载，不包含云端迁移。

<directory>
server/ - 带网页登录—Token—缓存同用户校验与本机数据清除能力的本地 API（3子目录：figma-session 会话与三来源清单、downloads 下载链路、storage 原子落盘）
src/ - React 可视化控制台（2子目录：components、lib），按「启动自动复验 → 凭据配对 → 本地下载工作台」组织
public/ - 浏览器品牌图标与用户操作指引等静态资产
automations/ - 原始 Playwright CLI 下载链路
scripts/ - 原始 Figma REST API 清单脚本
docs/ - 产品范围说明
</directory>

<config>
package.json - GUI、CLI、构建与验证入口
index.html - Vite Web 文档入口，声明页签品牌元数据并挂载 React 应用
vite.config.mts - React 构建、Tailwind ESM 插件、127.0.0.1 本机监听和 API 代理
playwright.config.ts - 原始 CLI 测试与下载配置
components.json - shadcn/ui 原语别名与主题边界
.env.example - 环境变量安全模板，记录 GUI、CLI 所需配置键但不含真实凭据
config.example.json - 可视化工具本地单账号配置模板，复制到 .local/config.json 后按设备填写
</config>

[PROTOCOL]: 变更时更新此头部，然后检查 AGENTS.md
