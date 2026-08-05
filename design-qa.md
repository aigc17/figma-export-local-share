# Design QA — Figma Pricing 亮色语言迁移

## Evidence

- Source visual truth: [Figma Pricing](https://www.figma.com/pricing/)
- Source capture: `/var/folders/0y/0pg0bj293p79bzsd_lqn_1m80000gn/T/figma-transit-design-qa/figma-pricing-reference.jpg`
- Implementation: `http://127.0.0.1:4310/`
- Implementation capture: `/var/folders/0y/0pg0bj293p79bzsd_lqn_1m80000gn/T/figma-transit-design-qa/figma-transit-light.jpg`
- State: 亮色模式、已连接工作台、准备下载视图、未选择文件
- Source capture: 1265 × 712 px；source CSS viewport 1280 × 720，DPR 2
- Implementation capture: 2275 × 1280 px；implementation CSS viewport 1707 × 960，DPR 0.75（应用窗口缩放）
- Normalization: 本任务迁移视觉语言而非克隆 Pricing 布局；全景比较用于确认黑白灰/多彩比例，组件级 computed-style 采样用于消除窗口缩放差异

## Full-view comparison

- 信息架构保持迁移工具原有两栏结构，没有照搬定价页布局。
- 与参考一致采用白色画布、黑色正文、浅灰分区和低装饰密度。
- 黑色只承担主操作；来源与工作区 Tab 统一使用中性浅灰表面。
- 多彩颜色集中在产品图标和真实状态提示；进度条统一使用 Figma 纯蓝，没有用渐变或分类染色替代信息层级。

## Focused region comparison

- Primary button: 实现为 `#000000` 背景、白字、8px 圆角、48px 主要操作高度、`box-shadow: none`；与参考的黑底白字、8px 圆角规则一致。
- Input: 白底、8px 圆角、浅灰边框、`box-shadow: none`；与参考的中性控件语言一致。
- Source/center tabs: 选中态为 `#F5F5F5` 浅灰、黑字、无投影；避免被误读为黑色操作按钮。
- Success badge: `#67FF7F` 强调绿、`#001E0B` 深色文字/图标、无可见描边；外层安全说明使用同样无描边的 `#F3FFE3` 浅绿表面。
- Card: 8px 圆角、1px 边框、无投影；模态浮层保留唯一允许的轻投影。

## Required fidelity surfaces

- Fonts and typography: 保留 Inter / SF Pro / system-ui 中性字体栈；正文 400、关键标题 500—600，接入页展示标题使用正常字重与紧凑字距。
- Spacing and layout rhythm: 4px 基础单位，控件 40px、主操作 48px；卡片统一 8px 圆角，按钮/输入/卡片零投影。
- Colors and visual tokens: 80% 黑白灰骨架、15% 产品/状态色、5% 强调色；黑色主按钮和 Figma 强调绿均已实测验证。
- Image quality and asset fidelity: 文件产品类型继续使用项目内 Figma 产品图标资产；本次不新增近似图形或占位资产。
- Copy and content: 保留批量导出、来源筛选、下载队列与本地安全说明的既有中文语义，没有把参考页营销文案带入工具。

## Comparison history

### Iteration 1

- [P2] 成功态只使用了公告浅绿，标签过淡；修复为浅绿表面 + `#67FF7F` 强调绿 + 深色文字/对勾。
- [P2] 来源和中心 Tab 使用黑色整块选中，被误读为主按钮；先改为分类浅色，复查后进一步统一为中性浅灰，消除无意义的来源染色。
- [P2] 原有卡片圆角与投影偏重；修复为 8px 圆角，Button/Input/Tabs/Card 全部移除投影。

### Iteration 2

- [P2] 浅绿成功表面仍使用绿色描边，重复表达同一语义；修复为透明边框占位，由浅绿底色和留白建立边界。
- [P2] 三个来源筛选分别使用灰、蓝、粉选中面，分类色干扰信息层级；修复为统一中性浅灰选中态，共享说明同步回归中性表面。
- [P1] 系统深色偏好会让 Tailwind `dark:hover` 泄漏进应用亮色主题，导致黑色主按钮悬浮时变白；修复为根节点 `.dark` class 驱动，并把主按钮 hover 收口为亮色 `#2C2C2C`、暗色 `#E5E5E5` 令牌。

### Iteration 3

- [P2] 全局清单告警使用高纯度黄色且展开后只有错误文本，没有补救动作；修复为低饱和亮黄提示、结构化详情弹窗和团队/项目直达链接。
- [P2] 清单读取失败与文件下载失败语义混淆；弹窗现在明确前者尚未进入下载清单，下载队列中的真实失败文件则提供准确的 Design/FigJam 直达按钮。
- [P3] Figma 403/404/429 原始英文错误直接暴露给用户；修复为中文权限、来源与限流说明，同时保留 HTTP 状态码供排查。

### Iteration 4

- [P3] 下载中任务同时使用浅黄整卡、黄色标签、转圈图标和进度条，反馈重复且抢占内容层级；修复为白底中性卡片，只保留局部状态与进度反馈。

### Iteration 5

- [P3] 蓝—青—绿进度渐变产生不必要的装饰感；修复为单一 `#0D99FF` Figma 蓝，加载、同步和下载共用同一进度语义。

### Post-fix evidence

- 成功标签实测：背景 `rgb(103, 255, 127)`，前景 `rgb(0, 30, 11)`，无投影。
- 成功标签实测：边框颜色为透明；浅绿提示与完成步骤使用相同无可见描边规则。
- 来源 Tab 实测：三个分类激活后均使用 `rgb(245, 245, 245)` 背景、黑色文字和中性边框，8px 圆角，无投影。
- 共享说明实测：背景 `rgb(245, 245, 245)`、边框 `rgb(229, 229, 229)`、中性灰文字。
- 中心 Tab 实测：背景 `rgb(245, 245, 245)`，6px 内圆角，无投影。
- 主按钮实测：黑底白字、8px 圆角、无投影。
- 主按钮 hover 实测：亮色根节点令牌为 `#2C2C2C`，暗色选择器只在 `.dark` 根节点生效，不再跟随系统偏好串色。
- 输入框实测：白底、8px 圆角、无投影。
- 清单告警实测：背景 `rgb(255, 249, 230)`、边界 `rgb(239, 227, 181)`、前景 `rgb(92, 72, 19)`。
- 告警弹窗实测：5 条异常来源均展示名称、中文原因、HTTP 状态和唯一的 Figma 项目链接；关闭后焦点状态正常恢复。
- 下载任务卡实测：下载中与等待态统一消费 `card: #FFFFFF`、`border: #E5E5E5`，源码中不再存在浅黄整卡分支。
- 进度条实测：填充色 `rgb(13, 153, 255)`，`background-image: none`，确认没有残留渐变。

## Interaction and runtime checks

- 已验证“下载历史 → 准备下载”Tab 双向切换，状态正确恢复。
- 已验证亮色主题、来源选中态、中心视图选中态和禁用下载按钮。
- 浏览器 console：0 warnings，0 errors。
- Build、ESLint、26 项 Node tests 全部通过。

## Findings

- 无剩余 P0 / P1 / P2。
- P3：后续可在真实下载任务运行时继续微调橙/绿/红状态密度，但不阻塞本次亮色语言迁移。

## Implementation checklist

- [x] DESIGN.md 设计规范
- [x] 黑色主按钮
- [x] 零投影按钮、输入、Tabs、卡片
- [x] 8px 卡片圆角
- [x] 浅色 Tab 选中态
- [x] Figma 强调绿与深色对勾
- [x] Figma 纯蓝进度条
- [x] 亮色浏览器检查与交互验证

final result: passed

[PROTOCOL]: 变更时更新此文档，然后检查 CLAUDE.md
