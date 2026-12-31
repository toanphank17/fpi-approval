"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Maximize2, Minus, Plus } from "lucide-react";
import { cn } from "@/lib/utils";

const MIN = 0.25;
const MAX = 4;
const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * Shows wide content (the paper form, an attached image) in its full layout, shrunk to the screen width, with
 * zoom buttons and a two-finger pinch that also work inside chat apps' built-in browsers, where the page itself
 * often can't be zoomed (Tom, 2026-12-31). On a wide screen the content keeps the full width and nothing changes.
 *
 * `paperWidth`: the width the content is laid out at before it is shrunk (null = the box's own width, zoom only).
 */
export function ZoomFit({ children, paperWidth = 860, className, label }: { children: ReactNode; paperWidth?: number | null; className?: string; label?: string }) {
  const t = useTranslations("common");
  const box = useRef<HTMLDivElement>(null);
  const [boxW, setBoxW] = useState(0);
  const [zoom, setZoom] = useState(1); // 1 = fit to the box
  useIsoLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBoxW(el.clientWidth));
    ro.observe(el);
    setBoxW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const layoutW = paperWidth && boxW ? Math.max(paperWidth, boxW) : boxW || undefined;
  const fit = layoutW && boxW ? boxW / layoutW : 1;
  const scale = fit * zoom;
  const narrow = !!paperWidth && !!boxW && boxW < paperWidth;
  const clamp = useCallback((z: number) => Math.min(MAX / fit, Math.max(MIN / fit, Math.min(z, 8))), [fit]);

  // two-finger pinch on the box; one finger still scrolls
  const pinch = useRef<{ d: number; z: number } | null>(null);
  const zoomRef = useRef(zoom);
  useEffect(() => { zoomRef.current = zoom; }, [zoom]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const dist = (e: TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    const start = (e: TouchEvent) => { if (e.touches.length === 2) pinch.current = { d: dist(e), z: zoomRef.current }; };
    const move = (e: TouchEvent) => {
      if (e.touches.length !== 2 || !pinch.current) return;
      e.preventDefault();
      setZoom(clamp(pinch.current.z * (dist(e) / pinch.current.d)));
    };
    const end = (e: TouchEvent) => { if (e.touches.length < 2) pinch.current = null; };
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end, { passive: true });
    el.addEventListener("touchcancel", end, { passive: true });
    return () => { el.removeEventListener("touchstart", start); el.removeEventListener("touchmove", move); el.removeEventListener("touchend", end); el.removeEventListener("touchcancel", end); };
  }, [clamp]);

  const showBar = narrow || paperWidth === null || zoom !== 1;
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      {showBar ? (
        <div className="flex items-center justify-end gap-1 print:hidden" role="toolbar" aria-label={label ?? t("zoom")}>
          <span className="mr-1 text-xs tabular-nums text-muted-foreground">{Math.round(scale * 100)}%</span>
          <button type="button" className="rounded-md border bg-white p-1.5 hover:bg-muted" aria-label={t("zoomOut")} onClick={() => setZoom((z) => clamp(z / 1.25))}><Minus className="size-4" /></button>
          <button type="button" className="inline-flex items-center gap-1 rounded-md border bg-white px-2 py-1 text-xs hover:bg-muted" onClick={() => setZoom(1)}><Maximize2 className="size-3.5" />{t("zoomFit")}</button>
          <button type="button" className="rounded-md border bg-white p-1.5 hover:bg-muted" aria-label={t("zoomIn")} onClick={() => setZoom((z) => clamp(z * 1.25))}><Plus className="size-4" /></button>
        </div>
      ) : null}
      <div ref={box} className="min-h-0 flex-1 overflow-auto overscroll-contain" data-testid="zoom-box">
        <div style={{ width: layoutW, zoom: scale }}>{children}</div>
      </div>
    </div>
  );
}
