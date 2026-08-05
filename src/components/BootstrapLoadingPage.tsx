/**
 * [INPUT]: 依赖 BootstrapProgress 分步状态与品牌按钮
 * [OUTPUT]: 对外提供进入工作台前的中间加载页：验证账号 → 发现组织/空间 → 拉取文件，失败时标准确的当前步骤
 * [POS]: components 的接入过渡场景，避免配对后直接丢进半空工作台
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import { CheckCircle2, CircleAlert, LoaderCircle, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import type { BootstrapProgress } from "@/lib/types";

const STEPS = [
  { key: "verify", label: "验证账号配对" },
  { key: "spaces", label: "发现组织与团队空间" },
  { key: "files", label: "拉取项目与文件列表" },
] as const;

function stepState(current: BootstrapProgress["step"], status: BootstrapProgress["status"], key: (typeof STEPS)[number]["key"]) {
  const order = ["verify", "spaces", "files", "done"] as const;
  type StepKey = (typeof order)[number];
  const normalized: StepKey = current === "error" || current === "idle" ? "verify" : current;
  const currentIndex = order.indexOf(normalized);
  const keyIndex = order.indexOf(key);
  if (status === "error" && keyIndex === Math.max(0, currentIndex)) return "error";
  if (current === "done" || keyIndex < currentIndex) return "done";
  if (keyIndex === currentIndex) return "active";
  return "pending";
}

export function BootstrapLoadingPage({
  progress,
  onRetry,
  onBack,
}: {
  progress: BootstrapProgress;
  onRetry?: () => void;
  onBack?: () => void;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <Card className="w-full max-w-xl overflow-hidden">
        <CardContent className="space-y-6 p-6 sm:p-8">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border bg-muted">
              {progress.status === "error" ? (
                <CircleAlert className="h-5 w-5 text-rose-500" />
              ) : progress.status === "done" ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-600" />
              ) : (
                <LoaderCircle className="h-5 w-5 animate-spin text-blue-500" />
              )}
            </div>
            <div className="min-w-0">
              <h1 className="text-lg font-semibold text-foreground">{progress.title || "正在准备工作台"}</h1>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">{progress.detail}</p>
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground">
              <span>准备进度</span>
              <span className="tabular-nums">{Math.max(0, Math.min(100, progress.percent))}%</span>
            </div>
            <Progress value={progress.percent} />
          </div>

          <ol className="space-y-3">
            {STEPS.map((step) => {
              const state = stepState(progress.step, progress.status, step.key);
              return (
                <li key={step.key} className="flex items-center gap-3 rounded-lg border border-border bg-card px-3 py-2.5">
                  <span className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold ${
                    state === "done"
                      ? "bg-success-surface text-success-foreground"
                      : state === "active"
                        ? "bg-blue-50 text-blue-700 dark:bg-blue-400/10 dark:text-blue-200"
                        : state === "error"
                          ? "bg-rose-50 text-rose-600"
                          : "bg-muted text-muted-foreground"
                  }`}>
                    {state === "done" ? <Check className="h-3.5 w-3.5" /> : state === "active" ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : state === "error" ? <CircleAlert className="h-3.5 w-3.5" /> : STEPS.findIndex((item) => item.key === step.key) + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-foreground">{step.label}</p>
                    {state === "active" && <p className="mt-0.5 text-[11px] text-muted-foreground">{progress.detail}</p>}
                    {state === "error" && progress.error && <p className="mt-0.5 text-[11px] text-rose-600">{progress.error}</p>}
                  </div>
                </li>
              );
            })}
          </ol>

          <div className="flex items-start gap-2 rounded-lg border border-transparent bg-success-surface px-3 py-2.5 text-xs leading-5 text-success-foreground">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <p>只会读取当前已配对账号下的组织与团队空间；切换空间后，左侧文件树会只显示该空间内容。</p>
          </div>

          {progress.status === "error" && (
            <div className="flex flex-wrap gap-2">
              {onRetry && <Button onClick={onRetry}>重试</Button>}
              {onBack && <Button variant="secondary" onClick={onBack}>返回连接设置</Button>}
            </div>
          )}
        </CardContent>
      </Card>
    </main>
  );
}

function Check({ className }: { className?: string }) {
  return <CheckCircle2 className={className} />;
}
