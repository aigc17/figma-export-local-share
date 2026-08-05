<coding_guidelines>
# server/figma-session/
> L2 | 父级: ../CLAUDE.md

> Figma 网页身份与非公开清单域：Cookie 凭据 → 身份/空间规则 → 页面发现 → 会话编排，换号与清除后不得复活旧账号会话。

## 成员清单
- `browser-session.mjs`: 会话生命周期编排；可配置独立 Profile 的 Playwright 持久会话，Cookie 先探测后销毁（过期/离线保留 Profile 并回退复验），Chrome/Cookie 登录成功后回调落盘，syncAuthCookie 供长会话回写轮换凭据，generation 保护启动复验与手动登录竞态；空间发现会合并自动恢复/手动进入的并发请求，并对 Figma 刚切换账号时的暂时空结果做递增短重试；reset 删除 Profile
- `cookies.mjs`: Cookie 域；多账号 Auth Cookie JSON + fuid 钉选解析、probeFigmaAuthCookie 无损活性探测（valid/invalid/offline/unknown）、受限 Chrome 下 CDP 回退读写与整站清空
- `cookies.test.mjs`: 多账号解析/URL 解码/fuid 钉选、活性探测“只有明确证据才判死”边界与 CDP 回退的回归验证
- `workspaces.mjs`: 身份与空间纯规则层；文件链接解析、session users 归一化、活跃身份选择、Token—网页身份匹配与 orgs/teams→spaces 折叠
- `workspaces.test.mjs`: 多产品 URL 解析、身份归一化/匹配、多账号活跃用户判定与空间折叠的回归验证
- `page-discovery.mjs`: 页面级发现层；文件网格等待、滚动收集 Design/FigJam/Slides 文件（DOM 链接 + React Fiber 双通道）、计划切换器/侧栏团队发现，零结果落盘诊断截图
- `file-sources.mjs`: 非团队来源镜像层；把无 REST 接口的草稿与直接共享页面折叠成「个人空间/草稿」「与我共享/直接共享」虚拟项目

**⚠️ 自指声明**：一旦本文件夹新增/删除/修改文件或职责变动，请立即更新本文档。

[PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
</coding_guidelines>
