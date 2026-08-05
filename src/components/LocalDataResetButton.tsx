/**
 * [INPUT]: 依赖 Button/Dialog 原语、lucide 图标与上层清除本机敏感数据动作
 * [OUTPUT]: 对外提供带明确影响范围和二次确认的“清除本机数据”入口，区分本机账本与不会删除的本地文件
 * [POS]: components 的安全交接操作，统一凭据、缓存、下载历史和登录会话的清理语义
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import { useState } from "react";
import { LoaderCircle, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

interface LocalDataResetButtonProps {
  busy: boolean;
  onClear: () => void;
}

export function LocalDataResetButton({ busy, onClear }: LocalDataResetButtonProps) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button size="sm" variant="ghost" aria-label="清除本机数据" disabled={busy} onClick={() => setOpen(true)}>
        <Trash2 className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">清除本机数据</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md p-6">
          <DialogHeader>
            <DialogTitle>清除 Figma Export Local 本机数据？</DialogTitle>
            <DialogDescription className="leading-6">
              将删除本机 Token、Auth Cookie、团队与文件清单缓存、下载历史和专用浏览器登录会话。已经下载到本地的文件不会被删除。
            </DialogDescription>
          </DialogHeader>
          <div className="mt-6 flex justify-end gap-2">
            <DialogClose asChild><Button variant="secondary" disabled={busy}>取消</Button></DialogClose>
            <Button variant="danger" disabled={busy} onClick={() => { setOpen(false); onClear(); }}>
              {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              确认清除
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
