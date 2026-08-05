/**
 * [INPUT]: 依赖 ThemeProvider 外观状态、shadcn Button 与 lucide 主题图标
 * [OUTPUT]: 对外提供 ThemeToggle 亮暗模式切换按钮，尺寸直接遵循 Button icon 规格
 * [POS]: components 的全局外观操作入口，与页面导航保持统一控件高度
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import { Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTheme } from "@/components/ThemeProvider";

export function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  return <Button variant="secondary" size="icon" onClick={() => setTheme(next)} aria-label={`切换到${next === "light" ? "亮色" : "暗色"}模式`} title={`切换到${next === "light" ? "亮色" : "暗色"}模式`}>
    {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
  </Button>;
}
