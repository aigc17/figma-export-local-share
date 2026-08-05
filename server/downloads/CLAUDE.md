<coding_guidelines>
# server/downloads/
> L2 | 父级: ../CLAUDE.md

> 本地下载域：路径规则 → 串行状态机 → 落盘 IO → 事实账本，一条文件从队列到磁盘的完整链路。

## 成员清单
- `download-manager.mjs`: 可控串行下载状态机，每个文件结束后重新随机等待 5–10 秒；细阶段 opening→loading→menu→preparing→transferring→saving + phaseDetail 心跳；磁盘不足、认证页面获取失败、登录过期或专用 Chrome 被关时快速失败并暂停队列且保留剩余 pending；成功后回写最新 authn Cookie；sidecar 写失败不降级成功下载
- `download-manager.test.mjs`: 状态机异常与任务控制回归验证，覆盖页面关闭收口、认证页面获取失败/登录过期/Chrome 关闭暂停队列、磁盘预检、运行中追加、已完成再下、全队列暂停继续、单项暂停清除、清空队列与落盘 ENOENT 回退
- `download-io.mjs`: 落盘与磁盘边界层；persistPlaywrightDownload 等下载完成再可靠 copy（saveAs 失败退回 copyFile），checkDiskSpace statfs 预检（拿不到证据不拦截），ENOENT/ENOSPC/权限错误中文化
- `download-history.mjs`: 可清除的本机下载事实账本（原子落盘、损坏留证）；annotate 按目录缓存扫盘结果，识别 sidecar 干净原名、旧版 名称(key) 与历史路径，单条 stat 失败不拖垮列表
- `download-history.test.mjs`: 事实账本回归验证，覆盖跨进程恢复、历史列表、失效记录过滤、干净命名 sidecar 与旧副本识别
- `path-utils.mjs`: 分类—团队/项目干净命名（无 ID、按 UTF-8 字节截断防 ENAMETOOLONG）、重名序号分配、保存目录安全边界、旧带 ID 目录兼容与文件类型 URL
- `path-utils.test.mjs`: 路径清洗与越界防护、干净命名、字节截断、重名序号、草稿/团队/共享镜像目录、旧目录候选及编辑器 URL 映射的回归验证

**⚠️ 自指声明**：一旦本文件夹新增/删除/修改文件或职责变动，请立即更新本文档。

[PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
</coding_guidelines>
