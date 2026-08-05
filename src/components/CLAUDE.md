# components/
> L2 | 父级: ../CLAUDE.md

成员清单
SetupPage.tsx: 接入门禁；全宽 sticky 顶栏与工作台同构；主路径 Chrome 登录 + PAT 配对；使用说明为行内小蓝字弹窗（重点亮红）；未连接但本机有已存账号时先弹「继续已存 / 添加新账号」再开 Chrome；Auth Cookie 与其他高级设置同为 details
BootstrapLoadingPage.tsx: 进入工作台前的中间加载页，分步展示验证账号 / 发现组织空间 / 拉取文件，失败时标准确的当前步骤
WorkspacePage.tsx: 本地下载工作台——左侧空间下拉（组织/独立团队/个人）；选中空间后自动抓该空间已匹配团队，分源缓存时间戳与逐队进度；空间严格隔离（团队空间不含草稿/共享）；刷新旁告警角标可单项重试；人机验证底栏横幅 + pacing 状态行；下载中合并底栏；已选/下载中/历史三面板
SecretField.tsx: 普通密码框 + 显示/隐藏 + 校验按钮三态（校验 / 校验中 / 已校验），被 SetupPage 复用
WorkspaceTabs.tsx: 基于 shadcn Tabs 的 40px 页面级双向导航，置于接入页/工作台顶栏正中；与主题按钮等高并按「连接设置 → 工作台」排列；首次验证前禁用工作台
ThemeProvider.tsx: 全局亮/暗主题状态边界，新用户默认亮色，把用户偏好持久化到 localStorage 并驱动根元素语义令牌
ThemeToggle.tsx: 基于 shadcn Button icon 规格的主题切换操作，与页面导航等高并在接入页与工作台页头右侧复用
LocalDataResetButton.tsx: 接入页与工作台复用的安全交接入口，二次确认后清除凭据、清单缓存、下载历史与浏览器会话，但保留本地已下载文件
ProductIcon.tsx: Figma 产品类型语义组件，把 API editorType 及其别名映射到 Design、FigJam、Slides、Buzz、Make、Sites 官方图标与展示名称，供树、选择区、队列和历史统一复用
ui/: shadcn 风格的无业务语义原语，集中承载交互状态与主题令牌

[PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
