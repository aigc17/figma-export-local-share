# Figma Export Local - 可视化的 Figma 文件本地下载客户端
Node.js 20.18+ + Express 5 + Playwright 1.60 + React 19 + Vite 6 + TailwindCSS 4 + shadcn/ui + Radix UI

> 本仓库只做本地下载。云端迁移、双账号导入等能力不在本产品范围。

<directory>
server/ - 带网页登录—Token—缓存同用户门禁与本机数据清除能力的本地 API（3子目录：figma-session 持久会话与三来源清单、downloads 本地下载链路、storage 原子落盘）
src/ - React 可视化控制台（2子目录：components、lib），按「启动自动复验 → 凭据配对 → 本地下载工作台」组织
public/ - 浏览器品牌图标与用户操作指引等静态资产
automations/ - 原始 Playwright CLI 下载链路
scripts/ - 原始 Figma REST API 清单脚本
docs/ - 产品范围说明
</directory>

<config>
DESIGN.md - 基于 Figma Pricing 采样沉淀的亮色设计语言，约束黑色主操作、中性色骨架、多彩语义与组件比例
design-qa.md - 记录 Figma Pricing 视觉语言迁移的同屏证据、组件实测、修复迭代与最终验收结论
package.json - GUI、CLI、构建与验证入口
index.html - Vite Web 文档入口，声明页签品牌元数据并挂载 React 应用
vite.config.mts - React 构建、Tailwind ESM 插件、127.0.0.1 本机监听和 API 代理
playwright.config.ts - 原始 CLI 测试与下载配置
components.json - shadcn/ui 原语别名、CSS Variables 与主题边界
.env.example - 环境变量安全模板，记录 GUI、CLI 所需配置键但不含真实凭据
config.example.json - 可视化工具本地单账号配置模板，复制到 .local/config.json 后按设备填写
</config>

<delivery>
功能完成并通过 npm run verify（类型检查 → Lint → 测试 → 构建）后，默认提交并推送到 origin 当前分支；仅在用户明确要求保留本地时跳过云端版本。
</delivery>

[PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
