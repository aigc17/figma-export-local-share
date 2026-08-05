/**
 * [INPUT]: 依赖 shadcn 原语、SecretField、LocalDataResetButton、ThemeToggle、WorkspaceTabs、lucide-react 图标、网页登录与 Token 配对契约
 * [OUTPUT]: 对外提供两步首页：主路径 Chrome 登录（含切换账号）+ PAT 显式校验；使用说明为行内小蓝字弹窗、重点亮红；已存账号时先选「继续/新账号」再开 Chrome；Auth Cookie 与其他高级设置同为 details
 * [POS]: components 的入口门禁；顶栏三栏网格（品牌 / 页面 Tab / 操作）；强调专用 Chrome 勿关、单账号会话
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import { useState, type ReactNode } from "react";
import {
  ArrowRight,
  Check,
  ExternalLink,
  LoaderCircle,
  LockKeyhole,
  LogIn,
  Plus,
  ShieldCheck,
  Sparkles,
  UserRound,
  X,
  ZoomIn,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LocalDataResetButton } from "@/components/LocalDataResetButton";
import { SecretField } from "@/components/SecretField";
import { ThemeToggle } from "@/components/ThemeToggle";
import { WorkspaceTabs } from "@/components/WorkspaceTabs";
import { authBadge, authStatusLabels } from "@/lib/labels";
import type { RememberedChromeAccount } from "@/lib/remembered-account";
import type { AccessStatus, AppConfig, AuthStatus } from "@/lib/types";

/** 弹窗重点强调色：比 danger-foreground 更亮，保证一眼可见。 */
const EMPHASIS_RED = "text-[#E03E52]";

interface SetupPageProps {
  config: AppConfig;
  auth: AuthStatus;
  accessStatus: AccessStatus;
  credentialsPaired: boolean;
  token: string;
  authCookie: string;
  busy: string | null;
  canOpenWorkspace: boolean;
  rememberedAccount: RememberedChromeAccount | null;
  onTokenChange: (value: string) => void;
  onTokenCommit: () => void;
  onCookieChange: (value: string) => void;
  onCookieCommit: () => void;
  onConfigChange: (config: AppConfig) => void;
  onOpenLogin: (options?: { replace?: boolean }) => void;
  onContinue: () => void;
  onOpenWorkspace: () => void;
  onClearLocalData: () => void;
}

interface SetupStepProps {
  number: number;
  title: string;
  description: string;
  complete: boolean;
  last?: boolean;
  action?: ReactNode;
  children: ReactNode;
}

function SetupStep({ number, title, description, complete, last, action, children }: SetupStepProps) {
  return (
    <section className="relative pl-11">
      {!last && <span aria-hidden className="absolute bottom-[-24px] left-[13px] top-8 w-px bg-border" />}
      <span className={`absolute left-0 top-0 flex h-7 w-7 items-center justify-center rounded-full border text-xs font-semibold ${complete ? "border-transparent bg-success-surface text-success-foreground" : "border-foreground/20 bg-muted text-foreground"}`}>
        {complete ? <Check className="h-3.5 w-3.5" /> : number}
      </span>
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-foreground">{title}</h3>
          <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{description}</p>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {action}
        </div>
      </div>
      {children}
    </section>
  );
}

function GuideKeyword({ children }: { children: ReactNode }) {
  return <span className="mx-0.5 inline-flex rounded-md border border-blue-300 bg-blue-50 px-1.5 py-0.5 font-semibold text-blue-800 dark:border-blue-400/25 dark:bg-blue-400/10 dark:text-blue-200">{children}</span>;
}

function GuideImageButton({ src, alt, label, onOpen }: { src: string; alt: string; label: string; onOpen: () => void }) {
  return (
    <Button variant="ghost" className="group relative h-auto w-full overflow-hidden rounded-lg border border-border bg-muted p-0 text-left" onClick={onOpen} aria-label={label}>
      <img src={src} alt={alt} className="w-full" />
      <span className="absolute bottom-3 right-3 inline-flex items-center gap-1.5 rounded-md bg-black px-2.5 py-1.5 text-xs text-white transition group-hover:bg-black/80">
        <ZoomIn className="h-3.5 w-3.5" />点击放大
      </span>
    </Button>
  );
}

function GuideImagePreview({ src, alt, label, onClose }: { src: string; alt: string; label: string; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent hideClose aria-label={label} className="z-[70] flex max-h-[96vh] max-w-[96vw] items-center justify-center border-0 bg-transparent p-0 shadow-none">
        <Button className="absolute right-2 top-2 z-10" variant="secondary" size="icon" aria-label="关闭图片预览" onClick={onClose}><X className="h-5 w-5" /></Button>
        <img src={src} alt={alt} className="max-h-[92vh] max-w-[96vw] rounded-lg border border-border object-contain shadow-lg" />
      </DialogContent>
    </Dialog>
  );
}

export function SetupPage({
  config,
  auth,
  accessStatus,
  credentialsPaired,
  token,
  authCookie,
  busy,
  canOpenWorkspace,
  rememberedAccount,
  onTokenChange,
  onTokenCommit,
  onCookieChange,
  onCookieCommit,
  onConfigChange,
  onOpenLogin,
  onContinue,
  onOpenWorkspace,
  onClearLocalData,
}: SetupPageProps) {
  const [showChromeGuide, setShowChromeGuide] = useState(false);
  const [showAccountPicker, setShowAccountPicker] = useState(false);
  const [showCookieGuide, setShowCookieGuide] = useState(false);
  const [showCookieImagePreview, setShowCookieImagePreview] = useState(false);
  const [showTokenGuide, setShowTokenGuide] = useState(false);
  const [showTokenImagePreview, setShowTokenImagePreview] = useState(false);
  const authReady = auth.status === "connected" && Boolean(auth.identity);
  const tokenReady = accessStatus.status === "unlocked" && Boolean(accessStatus.identity);
  // 接入只验网页登录 + Token；本机下载路径有服务端默认值，在工作台展示。
  const ready = credentialsPaired || (Boolean(token.trim() || config.tokenConfigured) && (authReady || Boolean(authCookie.trim() || config.authCookieConfigured)));
  const verifying = ["verify", "token-verify", "cookie-verify", "account-restore"].includes(busy || "");
  const rememberedLabel = rememberedAccount?.handle || rememberedAccount?.email || "";
  const loginBusy = busy === "login" || verifying;

  function requestLogin(options?: { replace?: boolean }) {
    // 已连接：直接打开当前会话；主动换号走 replace。
    if (authReady || options?.replace) {
      onOpenLogin(options);
      return;
    }
    // 未连接但本机记过账号：先问继续已存还是添加新账号，再打开 Chrome。
    if (rememberedAccount) {
      setShowAccountPicker(true);
      return;
    }
    onOpenLogin();
  }

  function continueRememberedAccount() {
    setShowAccountPicker(false);
    onOpenLogin();
  }

  function addNewAccount() {
    setShowAccountPicker(false);
    onOpenLogin({ replace: true });
  }

  return (
    <main className="flex min-h-screen flex-col bg-background">
      {/* 与工作台同构：左品牌 · 中页面 Tab · 右操作，三栏网格保证 Tab 视觉居中。 */}
      <header className="sticky top-0 z-40 grid h-16 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 border-b border-border bg-card/95 px-4 backdrop-blur sm:px-5">
        <div className="flex min-w-0 items-center gap-3 justify-self-start">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-card">
            <svg viewBox="0 0 32 32" className="h-5 w-5" aria-hidden>
              <path d="M7 6h10a4 4 0 0 1 0 8h-6a4 4 0 0 0 0 8h12" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" className="text-blue-500" />
              <path d="m19 18 4 4-4 4" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="text-emerald-500" />
            </svg>
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="truncate text-sm font-semibold text-foreground">Figma Export Local</p>
              {(accessStatus.identity?.handle || auth.identity?.handle) && (
                <Badge variant="neutral" className="max-w-[12rem] truncate">
                  {accessStatus.identity?.handle || auth.identity?.handle}
                </Badge>
              )}
              <Badge variant="neutral" className="hidden sm:inline-flex">
                <LockKeyhole className="mr-1 h-3 w-3" />数据仅保存在本机
              </Badge>
            </div>
            <p className="truncate text-[11px] text-subtle">连接 Figma 账号后进入本地下载工作台</p>
          </div>
        </div>
        <div className="justify-self-center">
          <WorkspaceTabs active="setup" canOpenWorkspace={canOpenWorkspace} onOpenWorkspace={onOpenWorkspace} onOpenSetup={() => {}} />
        </div>
        <div className="flex shrink-0 items-center justify-end gap-2 justify-self-end">
          <LocalDataResetButton busy={busy === "clear-local-data"} onClear={onClearLocalData} />
          <ThemeToggle />
        </div>
      </header>

      <div className="relative flex flex-1 items-center justify-center px-4 py-10 sm:px-6">
      <div className="relative w-full max-w-6xl">
        <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(520px,1.15fr)] lg:items-center">
          <section>
            <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-transparent bg-success-surface px-3 py-1.5 text-xs font-medium text-success-foreground">
              <Sparkles className="h-3.5 w-3.5" />按顺序完成两步，即可开始本地下载
            </div>
            <h1 className="max-w-none text-5xl font-normal leading-[1.08] tracking-[-0.04em] text-foreground sm:text-6xl lg:whitespace-nowrap">
              批量导出 Figma 文件
            </h1>
            <p className="mt-5 max-w-lg text-sm leading-7 text-muted-foreground">
              填写访问凭据。验证并发现团队后立即进入本地下载工作台，项目与文件将在后台载入。
            </p>
            <div className="mt-6 flex max-w-lg gap-3 rounded-lg border border-transparent bg-success-surface p-4 text-xs leading-5 text-success-foreground">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
              <p>
                <strong className="font-semibold">你的数据只保存在本地电脑。</strong>
                Token、Cookie、文件清单与下载结果不会被本工具上传、收集或转发；仅在验证和下载时直接请求 Figma 官方服务。
              </p>
            </div>
            <div className="mt-8 space-y-3">
              {["验证成功后自动发现全部可访问团队", "团队、项目、文件保持原有层级", "凭据与下载结果始终留在本机"].map((label) => (
                <div key={label} className="flex items-center gap-2.5 text-xs text-muted-foreground">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-success-surface text-success-foreground"><Check className="h-3 w-3" /></span>{label}
                </div>
              ))}
            </div>
          </section>

          <Card className="overflow-hidden">
            <div className="flex items-center justify-between gap-3 border-b border-border px-6 py-5">
              <div className="min-w-0">
                <h2 className="text-lg font-semibold text-foreground">连接 Figma 账号</h2>
                <p className="mt-1 text-xs text-muted-foreground">登录后粘贴密钥并点「校验」，确认网页与 Token 属于同一个 Figma 用户。</p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1.5">
                <Badge variant={credentialsPaired ? "success" : authBadge(auth.status)}>{credentialsPaired ? "账号已配对" : authStatusLabels[auth.status]}</Badge>
                {(accessStatus.identity?.handle || auth.identity?.handle) && (
                  <span className="max-w-[10rem] truncate text-[11px] text-muted-foreground">
                    {accessStatus.identity?.handle || auth.identity?.handle}
                  </span>
                )}
              </div>
            </div>

            <CardContent className="space-y-6 p-6">
              <SetupStep
                number={1}
                title="步骤一 · 打开专用 Chrome 登录"
                description="需本机已安装 Google Chrome。工具会用系统 Chrome 打开独立登录档案，不会另装浏览器。"
                complete={authReady}
              >
                <div className="rounded-xl border border-border bg-card p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-xs font-semibold text-foreground">Chrome 登录</p>
                        {authReady && (
                          <span className="inline-flex items-center gap-1 rounded-md border border-border bg-muted px-1.5 py-0.5 text-[10px] font-medium text-foreground">
                            <Check className="h-3 w-3" />
                            已连接
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
                        {auth.status === "connected" && auth.identity?.handle
                          ? `当前网页账号：${auth.identity.handle}`
                          : "适合邮箱、SSO 或 2FA。点击后会调用本机 Google Chrome，并使用项目专用档案，不是你日常浏览器窗口。"}
                      </p>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                    <Button className="w-full sm:flex-1" size="sm" variant="secondary" disabled={loginBusy} onClick={() => requestLogin()}>
                      {busy === "login" ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <LogIn className="h-3.5 w-3.5" />}
                      {authReady ? "打开当前会话" : rememberedAccount ? "选择账号并登录" : "打开 Chrome 登录"}
                    </Button>
                    {(authReady || rememberedAccount) && (
                      <Button
                        className="w-full sm:w-auto"
                        size="sm"
                        variant="ghost"
                        disabled={loginBusy}
                        onClick={() => requestLogin({ replace: true })}
                        title="清除当前网页会话后重新登录；换号请用这里，不要在同一窗口里叠多个账号"
                      >
                        切换账号
                      </Button>
                    )}
                  </div>
                  {!authReady && rememberedAccount && (
                    <p className="mt-2 text-[11px] leading-4 text-muted-foreground">
                      本机记过账号 <span className="font-medium text-foreground">{rememberedLabel}</span>
                      ，点击登录后可选择继续或添加新账号。
                    </p>
                  )}
                  <p className="mt-2 text-[11px] leading-4 text-muted-foreground">
                    登录前请确认本机 Chrome、专用窗口与单账号规则。
                    <button
                      type="button"
                      className="ml-1 text-[11px] font-medium text-blue-600 underline-offset-2 hover:underline dark:text-blue-400"
                      onClick={() => setShowChromeGuide(true)}
                    >
                      使用说明
                    </button>
                  </p>

                  <details className="mt-3 text-xs text-muted-foreground">
                    <summary className="cursor-pointer select-none hover:text-foreground">高级设置 · Auth Cookie（可选）</summary>
                    <div className="mt-3 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <p className="text-[11px] leading-5 text-muted-foreground">
                          仅在自动恢复失败，或需要手动注入已有登录态时使用。成功后同样会打开专用 Chrome，并写入本机以便重启恢复。
                        </p>
                        <button
                          type="button"
                          className="shrink-0 text-[11px] font-medium text-blue-600 underline-offset-2 hover:underline dark:text-blue-400"
                          onClick={() => setShowCookieGuide(true)}
                        >
                          获取教程
                        </button>
                      </div>
                      <SecretField
                        value={authCookie}
                        onChange={onCookieChange}
                        onVerify={onCookieCommit}
                        verifying={busy === "cookie-verify"}
                        disabled={verifying && busy !== "cookie-verify"}
                        configured={config.authCookieConfigured && (auth.method === "cookie" || Boolean(authCookie.trim()))}
                        placeholder="粘贴 __Host-figma.authn"
                      />
                      <div className="space-y-1.5 text-[11px] leading-5 text-muted-foreground">
                        <p>Cookie 登录也会启动专用 Chrome；请保持该窗口开启，不要用你日常浏览器窗口代替。</p>
                        <p>多账号 JSON 必须能对应步骤二的 Token 用户，否则可能落到默认账号并串号。一次只维护一个导出账号。</p>
                      </div>
                    </div>
                  </details>
                </div>
                <p className="mt-2 text-[11px] leading-4 text-subtle">{auth.message}{auth.identity?.handle ? ` · 网页账号：${auth.identity.handle}` : ""}</p>
              </SetupStep>

              <SetupStep
                number={2}
                title="步骤二 · 填写 Personal Access Token"
                description="粘贴 Token 后点「校验」，并与网页登录账号核对。"
                complete={tokenReady}
                last
                action={<button type="button" className="text-[11px] font-medium text-blue-600 underline-offset-2 hover:underline dark:text-blue-400" onClick={() => setShowTokenGuide(true)}>获取教程</button>}
              >
                <SecretField
                  id="token"
                  value={token}
                  onChange={onTokenChange}
                  onVerify={onTokenCommit}
                  verifying={busy === "token-verify"}
                  disabled={verifying && busy !== "token-verify"}
                  configured={config.tokenConfigured || tokenReady}
                  placeholder="figd_..."
                />
                <p className="mt-2 text-[11px] leading-4 text-subtle">
                  {accessStatus.reason}
                  {accessStatus.identity?.handle ? ` · Token 账号：${accessStatus.identity.handle}` : ""}
                </p>
              </SetupStep>

              <details className="ml-11 text-xs text-muted-foreground">
                <summary className="cursor-pointer select-none hover:text-foreground">其他高级设置</summary>
                <div className="mt-3 max-w-xs space-y-2">
                  <Label htmlFor="wait-timeout">文件间隔（毫秒）</Label>
                  <Input id="wait-timeout" type="number" min={10000} step={1000} value={config.waitTimeout} onChange={(event) => onConfigChange({ ...config, waitTimeout: Number(event.target.value) })} />
                </div>
              </details>

              <Button size="lg" className="w-full" disabled={!ready || verifying} onClick={onContinue}>
                {verifying ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                {verifying ? "正在自动验证账号…" : canOpenWorkspace ? "进入工作台" : "完成配对并进入工作台"}
                {!verifying && <ArrowRight className="h-4 w-4" />}
              </Button>
              {!ready && <p className="text-center text-[11px] text-warning-muted">请补全登录态与 Access Token；密钥粘贴后点「校验」保存</p>}
            </CardContent>
          </Card>
        </div>
      </div>
      </div>

      <Dialog open={showChromeGuide} onOpenChange={setShowChromeGuide}>
        <DialogContent hideClose className="max-w-lg">
          <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
            <DialogHeader>
              <DialogTitle id="chrome-guide-title">Chrome 登录使用说明</DialogTitle>
              <DialogDescription>完成登录前请先确认这三条，避免会话中断或串号。</DialogDescription>
            </DialogHeader>
            <Button variant="ghost" size="icon" aria-label="关闭使用说明" onClick={() => setShowChromeGuide(false)}>
              <X className="h-5 w-5" />
            </Button>
          </div>
          <div className="space-y-3 p-5">
            {[
              {
                title: "请先安装 Google Chrome",
                body: (
                  <>
                    本工具不会自动下载 Chrome；
                    <span className={`font-semibold ${EMPHASIS_RED}`}>未安装时无法完成登录与本机导出</span>
                    。
                    <span className={`font-semibold ${EMPHASIS_RED}`}>Chromium / Edge 不能替代</span>
                    。
                  </>
                ),
              },
              {
                title: "请保持专用 Chrome 窗口开启",
                body: (
                  <>
                    <span className={`font-semibold ${EMPHASIS_RED}`}>关闭后网页登录会断开</span>
                    ，清单刷新和文件下载都需要重新连接。
                  </>
                ),
              },
              {
                title: "一次只使用一个 Figma 账号",
                body: (
                  <>
                    本工具共用同一专用档案；
                    <span className={`font-semibold ${EMPHASIS_RED}`}>窗口里切换/叠加其他账号</span>
                    ，或未按 Token 钉选多账号 Cookie，都可能
                    <span className={`font-semibold ${EMPHASIS_RED}`}>导致清单与下载串号</span>
                    。换号请点「切换账号」。
                  </>
                ),
              },
            ].map((item, index) => (
              <div key={item.title} className="rounded-lg border border-border bg-muted/45 p-3">
                <div className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
                    {index + 1}
                  </span>
                  <div className="min-w-0">
                    <p className={`text-sm font-semibold ${EMPHASIS_RED}`}>{item.title}</p>
                    <p className="mt-1 text-xs leading-6 text-muted-foreground">{item.body}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={showAccountPicker} onOpenChange={setShowAccountPicker}>
        <DialogContent hideClose className="max-w-md">
          <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
            <DialogHeader>
              <DialogTitle id="account-picker-title">选择登录方式</DialogTitle>
              <DialogDescription>
                本机记过 Figma 账号
                {rememberedLabel ? ` ${rememberedLabel}` : ""}
                。请选择继续已存账号，或清除会话后添加新账号。
              </DialogDescription>
            </DialogHeader>
            <Button variant="ghost" size="icon" aria-label="关闭账号选择" onClick={() => setShowAccountPicker(false)}>
              <X className="h-5 w-5" />
            </Button>
          </div>
          <div className="space-y-3 p-5">
            <button
              type="button"
              className="flex w-full items-start gap-3 rounded-lg border border-border bg-card px-4 py-3 text-left transition hover:bg-muted/60"
              disabled={loginBusy}
              onClick={continueRememberedAccount}
            >
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-muted">
                <UserRound className="h-4 w-4" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-foreground">继续已存账号</span>
                <span className="mt-1 block text-xs leading-5 text-muted-foreground">
                  使用本机专用 Chrome 档案恢复
                  {rememberedLabel ? ` ${rememberedLabel}` : "上次账号"}
                  ，不会清除当前登录态。
                </span>
              </span>
            </button>
            <button
              type="button"
              className="flex w-full items-start gap-3 rounded-lg border border-border bg-card px-4 py-3 text-left transition hover:bg-muted/60"
              disabled={loginBusy}
              onClick={addNewAccount}
            >
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-muted">
                <Plus className="h-4 w-4" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-foreground">添加新账号</span>
                <span className="mt-1 block text-xs leading-5 text-muted-foreground">
                  清除当前专用会话后打开 Figma 登录页，适合换号；请不要在同一窗口叠多个账号。
                </span>
              </span>
            </button>
            <p className={`text-[11px] leading-5 ${EMPHASIS_RED}`}>
              一次只使用一个 Figma 账号。换号请走「添加新账号 / 切换账号」，避免清单与下载串号。
            </p>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={showCookieGuide} onOpenChange={setShowCookieGuide}>
          <DialogContent hideClose>
            <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-border bg-popover/95 px-5 py-4 backdrop-blur">
              <DialogHeader><DialogTitle id="cookie-guide-title">如何获取 Figma Auth Cookie</DialogTitle><DialogDescription>复制 <code>__Host-figma.authn</code> 的 Value。</DialogDescription></DialogHeader>
              <Button variant="ghost" size="icon" aria-label="关闭教程" onClick={() => setShowCookieGuide(false)}><X className="h-5 w-5" /></Button>
            </div>
            <div className="grid gap-5 p-5 lg:grid-cols-[360px_minmax(0,1fr)] lg:items-start">
              <div className="space-y-3">
                {[
                  ["1", <>登录要导出的 Figma 账号，按 <GuideKeyword>F12</GuideKeyword> 打开开发者工具；Mac 使用 <GuideKeyword>⌘⌥I</GuideKeyword>。</>],
                  ["2", <>点击顶部的 <GuideKeyword>Application</GuideKeyword>；如果未显示，请在 <GuideKeyword>»</GuideKeyword> 菜单中查找。</>],
                  ["3", <>左侧展开 <GuideKeyword>Cookies</GuideKeyword>，点击 <GuideKeyword>https://www.figma.com</GuideKeyword>。</>],
                  ["4", <>找到名称为 <GuideKeyword>__Host-figma.authn</GuideKeyword> 的 Cookie，复制它的 <GuideKeyword>Value</GuideKeyword>。</>],
                ].map(([number, description]) => (
                  <div key={String(number)} className="flex gap-3 rounded-lg border border-border bg-muted/45 p-3">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">{number}</span>
                    <p className="text-xs leading-6 text-muted-foreground">{description}</p>
                  </div>
                ))}
                <div className="rounded-lg border border-warning-border bg-warning-surface px-3 py-2.5 text-xs leading-5 text-warning-foreground">
                  只复制 <strong>__Host-figma.authn</strong> 的 Value，不要复制 authn-state、authn.mac 或其他 Cookie。
                </div>
              </div>
              <GuideImageButton src="/guides/figma-auth-cookie.png" alt="在 Chrome 开发者工具的 Application、Cookies 中复制 __Host-figma.authn Value" label="放大 Cookie 获取教程图片" onOpen={() => setShowCookieImagePreview(true)} />
            </div>
          </DialogContent>
      </Dialog>

      {showCookieImagePreview && (
        <GuideImagePreview src="/guides/figma-auth-cookie.png" alt="放大的 Figma Auth Cookie 获取教程" label="Cookie 教程图片放大预览" onClose={() => setShowCookieImagePreview(false)} />
      )}

      <Dialog open={showTokenGuide} onOpenChange={setShowTokenGuide}>
          <DialogContent hideClose>
            <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-border bg-popover/95 px-5 py-4 backdrop-blur">
              <DialogHeader>
                <DialogTitle id="token-guide-title">如何创建 Personal Access Token</DialogTitle>
                <DialogDescription>在 Figma 账号设置中创建一个仅供 Figma Export Local 使用的 Token。</DialogDescription>
              </DialogHeader>
              <Button variant="ghost" size="icon" aria-label="关闭 Token 教程" onClick={() => setShowTokenGuide(false)}><X className="h-5 w-5" /></Button>
            </div>
            <div className="grid gap-5 p-5 lg:grid-cols-[360px_minmax(0,1fr)] lg:items-start">
              <div className="space-y-4">
                {([
                  ["1", "打开账号设置", <>登录 Figma，在文件浏览器左上角点击 <GuideKeyword>账号菜单</GuideKeyword>，选择 <GuideKeyword>Settings</GuideKeyword>。</>],
                  ["2", "进入安全设置", <>在设置页面点击 <GuideKeyword>Security</GuideKeyword> 标签。</>],
                  ["3", "创建新 Token", <>找到 <GuideKeyword>Personal access tokens</GuideKeyword>，点击 <GuideKeyword>Generate new token</GuideKeyword>。</>],
                  ["4", "勾选全部权限", <>名称填写 <GuideKeyword>Figma Export Local</GuideKeyword>，设置有效期，将权限列表中的选项 <GuideKeyword>全部勾选</GuideKeyword>。</>],
                  ["5", "立即复制并粘贴", <>点击 <GuideKeyword>Generate token</GuideKeyword>，复制生成的 Token，回到本页粘贴到输入框。</>],
                ] as const).map(([number, title, description]) => (
                  <div key={number} className="flex gap-3">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">{number}</span>
                    <div><p className="text-sm font-medium text-foreground">{title}</p><p className="mt-1 text-xs leading-5 text-muted-foreground">{description}</p></div>
                  </div>
                ))}
                <div className="rounded-lg border border-warning-border bg-warning-surface p-3 text-xs leading-5 text-warning-foreground">
                  Token 只会在生成后显示一次。离开页面前请立即复制；丢失后只能重新生成。
                </div>
                <a className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground underline underline-offset-4 hover:opacity-65" href="https://help.figma.com/hc/en-us/articles/8085703771159-Manage-personal-access-tokens" target="_blank" rel="noreferrer">
                  查看 Figma 官方教程 <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
              <GuideImageButton src="/guides/figma-access-token.png" alt="Figma 设置、Security、Personal access tokens 与 Generate token 的位置示例" label="放大 Personal Access Token 教程图片" onOpen={() => setShowTokenImagePreview(true)} />
            </div>
          </DialogContent>
      </Dialog>

      {showTokenImagePreview && (
        <GuideImagePreview src="/guides/figma-access-token.png" alt="放大的 Figma Personal Access Token 创建教程" label="Token 教程图片放大预览" onClose={() => setShowTokenImagePreview(false)} />
      )}
    </main>
  );
}
