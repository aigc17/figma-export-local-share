/**
 * [INPUT]: 依赖 Figma API 的 editorType 字符串与 public/product-icons 官方 SVG 资产
 * [OUTPUT]: 对外提供 ProductIcon 与 getFigmaProductLabel，把文件类型稳定映射为 Design、FigJam、Slides、Buzz、Make、Sites 的视觉和文案
 * [POS]: components 的文件类型语义边界，供文件树、选择清单、下载队列和历史共同复用，避免各场景自行猜测图标
 * [PROTOCOL]: 变更时更新此头部，然后检查 CLAUDE.md
 */
import type { CSSProperties } from "react";

type ProductKey = "design" | "figjam" | "slides" | "buzz" | "make" | "site";

const productLabels: Record<ProductKey, string> = {
  design: "Figma Design",
  figjam: "FigJam",
  slides: "Figma Slides",
  buzz: "Figma Buzz",
  make: "Figma Make",
  site: "Figma Sites",
};

function getProductKey(editorType?: string | null): ProductKey {
  const normalized = String(editorType || "").trim().toLowerCase();
  if (normalized.includes("figjam") || normalized.includes("board") || normalized.includes("whiteboard")) return "figjam";
  if (normalized.includes("slide")) return "slides";
  if (normalized.includes("buzz")) return "buzz";
  if (normalized.includes("make")) return "make";
  if (normalized.includes("site")) return "site";
  return "design";
}

export function getFigmaProductLabel(editorType?: string | null) {
  return productLabels[getProductKey(editorType)];
}

interface ProductIconProps {
  editorType?: string | null;
  size?: number;
  className?: string;
}

export function ProductIcon({ editorType, size = 16, className = "" }: ProductIconProps) {
  const productKey = getProductKey(editorType);
  const style = { width: size, height: size } as CSSProperties;
  return <img src={`/product-icons/${productKey}.svg`} alt="" aria-hidden draggable={false} className={`shrink-0 ${className}`} style={style} />;
}
