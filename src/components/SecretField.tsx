/**
 * [INPUT]: 依赖 shadcn Button/Input 与 lucide 图标
 * [OUTPUT]: 对外提供 SecretField：普通可编辑密码框 + 显示/隐藏 + 校验按钮三态（校验 / 校验中 / 已校验）
 * [POS]: components 的凭据输入范式；校验成功后保留当前输入以便查看与二次编辑，值变更后按钮回到「校验」
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { CheckCircle2, Eye, EyeOff, LoaderCircle, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export interface SecretFieldProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  /** 仅在输入框有可提交内容时触发；调用方负责保存/校验，且校验成功后应保留 value。 */
  onVerify: () => void;
  verifying?: boolean;
  disabled?: boolean;
  /** 本机是否已有通过校验的凭据。 */
  configured?: boolean;
  /** 空框占位（figd_... / Cookie 名），禁止假圆点或状态文案。 */
  placeholder?: string;
  compact?: boolean;
  className?: string;
  inputClassName?: string;
}

export function SecretField({
  id,
  value,
  onChange,
  onVerify,
  verifying = false,
  disabled = false,
  configured = false,
  placeholder = "粘贴密钥",
  compact = false,
  className,
  inputClassName,
}: SecretFieldProps) {
  const [visible, setVisible] = useState(false);
  // 最近一次校验成功时的输入快照；与当前 value 相同则视为未改动。
  const [verifiedValue, setVerifiedValue] = useState<string | null>(null);
  const wasVerifyingRef = useRef(false);

  const trimmed = value.trim();
  const hasInput = Boolean(trimmed);
  const isDirty = hasInput && trimmed !== (verifiedValue ?? "");
  // 已配置且用户未改：按钮显示已校验。会话恢复时 value 为空也算已校验（服务端有密文，前端不回显）。
  const showVerified = Boolean(configured) && !verifying && !isDirty && (hasInput ? trimmed === verifiedValue : true);
  const canVerify = hasInput && !verifying && !disabled && !showVerified;

  useEffect(() => {
    if (wasVerifyingRef.current && !verifying && configured && hasInput) {
      setVerifiedValue(trimmed);
    }
    wasVerifyingRef.current = verifying;
  }, [verifying, configured, hasInput, trimmed]);

  useEffect(() => {
    if (!configured) setVerifiedValue(null);
  }, [configured]);

  function handleVerify() {
    if (!canVerify) return;
    onVerify();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      handleVerify();
    }
  }

  return (
    <div className={cn("flex gap-2", className)}>
      <div className="relative min-w-0 flex-1">
        <Input
          id={id}
          type={visible ? "text" : "password"}
          value={value}
          disabled={disabled || verifying}
          autoComplete="off"
          spellCheck={false}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={handleKeyDown}
          className={cn(compact ? "h-8 pr-9 text-xs" : "h-10 pr-10", inputClassName)}
        />
        <Button
          type="button"
          size="icon"
          variant="ghost"
          disabled={disabled || verifying}
          className={cn(
            "absolute top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground",
            compact ? "right-0.5 h-7 w-7" : "right-1 h-8 w-8",
          )}
          aria-label={visible ? "隐藏密钥" : "显示密钥"}
          title={visible ? "隐藏" : "显示"}
          onClick={() => setVisible((current) => !current)}
        >
          {visible
            ? <EyeOff className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} />
            : <Eye className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} />}
        </Button>
      </div>
      <Button
        type="button"
        size={compact ? "sm" : "md"}
        variant={showVerified ? "secondary" : canVerify ? "primary" : "secondary"}
        disabled={showVerified || !canVerify}
        className={cn(
          "shrink-0",
          compact ? "h-8 min-w-[4.5rem] px-3 text-xs" : "min-w-[5.25rem]",
          showVerified && "border-transparent bg-success-surface text-success-foreground disabled:opacity-100",
        )}
        onClick={handleVerify}
      >
        {verifying ? (
          <><LoaderCircle className="h-3.5 w-3.5 animate-spin" />校验中</>
        ) : showVerified ? (
          <><CheckCircle2 className="h-3.5 w-3.5" />已校验</>
        ) : (
          <><ShieldCheck className="h-3.5 w-3.5" />校验</>
        )}
      </Button>
    </div>
  );
}
