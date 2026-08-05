/**
 * [INPUT]: 依赖 Radix Checkbox 可访问状态机、lucide Check/Minus 图标与 cn 样式合并
 * [OUTPUT]: 对外提供以黑色选中态表达的 Checkbox 批量选择原语，兼容 onChange 与 indeterminate 三态
 * [POS]: ui 原语层的布尔选择边界，被团队、项目和文件树共享
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import * as React from "react";
import * as CheckboxPrimitive from "@radix-ui/react-checkbox";
import { Check, Minus } from "lucide-react";
import { cn } from "@/lib/utils";

export interface CheckboxProps extends Omit<React.ComponentProps<typeof CheckboxPrimitive.Root>, "checked" | "onCheckedChange" | "onChange"> {
  checked?: boolean;
  indeterminate?: boolean;
  onChange?: React.ChangeEventHandler<HTMLInputElement>;
}

export function Checkbox({ className, indeterminate, checked, onChange, ...props }: CheckboxProps) {
  const state = indeterminate ? "indeterminate" : checked;
  return (
    <CheckboxPrimitive.Root
      checked={state}
      onCheckedChange={(next) => onChange?.({ target: { checked: next === true } } as React.ChangeEvent<HTMLInputElement>)}
      className={cn("peer inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border border-input bg-background text-primary-foreground outline-none transition hover:border-foreground focus-visible:ring-2 focus-visible:ring-ring/70 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary", className)}
      {...props}
    >
      <CheckboxPrimitive.Indicator>{indeterminate ? <Minus className="h-3 w-3" /> : <Check className="h-3 w-3" />}</CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}
