<coding_guidelines>
# server/
> L2 | 父级: ../CLAUDE.md

> 本地 API 组合根 + 三个领域子目录：身份门禁与官方 API 防腐留在根层，凭据/会话、下载链路、本机落盘各归其域。

## 子目录
- `figma-session/`: Figma 网页身份与非公开清单域（Cookie 探测/钉选 → 身份与空间规则 → 页面发现 → BrowserSession 会话编排）
- `downloads/`: 本地下载域（path-utils 路径规则 → download-manager 串行状态机 → download-io 落盘/磁盘边界 → download-history 事实账本）
- `storage/`: 本机状态落盘安全层（writeFileAtomic 原子写 + backupCorruptFile 损坏证据 + config-store/inventory-cache），所有 .local JSON 写入的唯一通道

## 成员清单
- `index.mjs`: Express 组合根；暴露 /auth/workspaces、本机数据清除、Chrome replace、Cookie 会话、渐进清单、/inventory/retry-warnings 失败来源局部重试、本地下载；16mb JSON 上限；进程级异常落盘 .local/server-errors.log
- `access-control.mjs`: 轻量 Token—缓存门禁，支持启动自动校验、无破坏凭据复验与显式换号；只有当前 Figma 用户与缓存 owner 一致才解锁
- `access-control.test.mjs`: 身份门禁回归验证，覆盖同账号自动解锁、无破坏复验、跨账号拒绝、旧缓存重置与失效 Token 锁定
- `figma-api.mjs`: Figma 公开 REST API 防腐层，仅纳入可本地保存的 Design/FigJam/Slides 并展开分支；提供单项目/单团队/多团队清单加载；共享限流时钟，429 全额尊重 retry-after
- `figma-api.test.mjs`: 身份与清单适配器回归，覆盖 Token 过期中文化、429 退避、单项目重试、Design/FigJam/Slides 产品边界、分支展开、受限项目隔离与多团队渐进聚合
- `creator-index.mjs`: “我创建的”事实索引，个人草稿直接纳入、共享来源显式排除、团队文件以 1.5s 低步频后台读取 metadata；运行中收到新完整清单时保留最新请求并在当前批次后按 records 去重补跑；原子落盘并对损坏缓存留 .corrupt 证据
- `creator-index.test.mjs`: 创建者索引回归验证，覆盖运行中清单更新补跑、草稿直通、共享排除、当前用户筛选与跨实例缓存复用

**⚠️ 自指声明**：一旦本文件夹新增/删除/修改文件或职责变动，请立即更新本文档。

[PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
</coding_guidelines>
