/**
 * [INPUT]: 依赖 shadcn Tabs 原语与 lucide-react 的设置、工作台图标
 * [OUTPUT]: 对外提供按「连接设置 → 工作台」顺序排列的 WorkspaceTabs，以标准 40px 外框建立一致双向导航
 * [POS]: components 的页面级导航边界；置于顶栏正中，与主题按钮等高，按「连接设置 → 工作台」顺序
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import { LayoutDashboard, Settings2 } from "lucide-react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

interface WorkspaceTabsProps {
  active: "workspace" | "setup";
  canOpenWorkspace: boolean;
  onOpenWorkspace: () => void;
  onOpenSetup: () => void;
}

export function WorkspaceTabs({ active, canOpenWorkspace, onOpenWorkspace, onOpenSetup }: WorkspaceTabsProps) {
  return (
    <Tabs value={active} onValueChange={(value) => value === "workspace" ? onOpenWorkspace() : onOpenSetup()}>
      <TabsList className="h-10" aria-label="页面导航">
      <TabsTrigger value="setup" className="text-sm">
        <Settings2 className="h-4 w-4" />连接设置
      </TabsTrigger>
      <TabsTrigger value="workspace" className="text-sm" disabled={!canOpenWorkspace} title={canOpenWorkspace ? "进入本地下载工作台" : "首次验证后可进入工作台"}>
        <LayoutDashboard className="h-4 w-4" />工作台
      </TabsTrigger>
      </TabsList>
    </Tabs>
  );
}
