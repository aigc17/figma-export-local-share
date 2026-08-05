<coding_guidelines>
# server/storage/
> L2 | 父级: ../CLAUDE.md

> 本机状态落盘安全层：所有 .local JSON 的写入必须原子、解析失败必须留证据、私密数据保持 0600。

## 成员清单
- `fs-utils.mjs`: writeFileAtomic（temp+rename 原子替换，0600 权限）与 backupCorruptFile（半截 JSON 复制为 .corrupt 证据），防止进程中断把凭据与缓存静默清零
- `fs-utils.test.mjs`: 原子写内容/权限/无临时残留与损坏证据备份的回归验证
- `config-store.mjs`: 本地私密配置边界，原子持久化 Token、Auth Cookie、多团队与下载策略；解析损坏留 .corrupt 证据；登录成功后由 BrowserSession 回写 authCookie
- `inventory-cache.mjs`: 带 Figma 用户 owner 绑定的本机多来源清单快照；按 teamId/personal/shared 分源 refreshedAtBySource；支持清除、渐进替换、部分失败保留与 mergeRetry（不推进时间戳）
- `inventory-cache.test.mjs`: 缓存跨进程恢复、按团队替换、分源时间戳、失败项目保留与局部重试合并的回归验证

**⚠️ 自指声明**：一旦本文件夹新增/删除/修改文件或职责变动，请立即更新本文档。

[PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
</coding_guidelines>
