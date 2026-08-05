# lib/
> L2 | 父级: ../CLAUDE.md

成员清单
api.ts: 本地 Express API 客户端；清单按当前空间已匹配 teamIds/个人源抓取（loadInventory options）、失败来源局部重试与下载作业
types.ts: Token—网页登录身份、InventoryLoadOptions/refreshedAtBySource、创建者索引、下载历史 outdated 与下载作业契约
labels.ts: 认证/作业/条目状态文案映射；formatDuration 预估剩余、formatElapsed 实测整秒总耗时
inventory-policy.ts: 分源新鲜度（默认 24h）与列表更新文案；按 teamId/personal/shared 判定是否复用缓存
remembered-account.ts: 浏览器 localStorage 记忆最近一次 Chrome 登录身份（仅 id/handle/email），供接入页「继续已存 / 添加新账号」选择；清除本机数据时同步抹掉
utils.ts: Tailwind 类名合并工具，为 shadcn 原语提供统一样式边界

[PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
