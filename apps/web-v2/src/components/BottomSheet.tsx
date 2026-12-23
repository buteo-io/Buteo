// The Map tab's draggable sheet: peek / half / full. Tapping the handle
// cycles, dragging snaps to the nearest height.
import { ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

export type Snap = "peek" | "half" | "full";
const CYCLE: Record<Snap, Snap> = { peek: "half", half: "full", full: "peek" };

/** Sheet heights for a container `h` pixels tall (tab bar excluded). */
export function snapHeights(h: number): Record<Snap, number> {
  return {
    peek: 132,
    half: Math.round(h * 0.46),
    full: Math.max(h - 110, 200),
  };
}

export function BottomSheet({
  snap,
  onSnap,
  head,
  children,
}: {
  snap: Snap;
  onSnap: (s: Snap) => void;
  head: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const [hs, setHs] = useState(() => snapHeights(700));
  const start = useRef<{ y: number; h: number; moved: boolean } | null>(null);
  const dragged = useRef(false);

  useEffect(() => {
    const parent = ref.current?.parentElement;
    if (!parent) return;
    const measure = () => setHs(snapHeights(parent.clientHeight - 88));
    measure();
    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(measure)
        : null;
    ro?.observe(parent);
    return () => ro?.disconnect();
  }, []);

  const onDown = (e: React.PointerEvent) => {
    if ((e.target as Element).closest(".mhead button, .mhead select")) return;
    start.current = {
      y: e.clientY,
      h: ref.current?.offsetHeight ?? hs[snap],
      moved: false,
    };
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    const s = start.current;
    if (!s) return;
    const dy = s.y - e.clientY;
    if (Math.abs(dy) > 4) s.moved = true;
    if (s.moved) setDrag(Math.max(90, Math.min(hs.full + 20, s.h + dy)));
  };
  const onUp = () => {
    const s = start.current;
    start.current = null;
    if (!s) return;
    if (!s.moved) return;
    // The click that ends a drag on the handle must not also cycle.
    dragged.current = true;
    setTimeout(() => (dragged.current = false), 50);
    const h = drag ?? s.h;
    setDrag(null);
    const nearest = (Object.keys(hs) as Snap[]).sort(
      (a, b) => Math.abs(hs[a] - h) - Math.abs(hs[b] - h),
    )[0];
    onSnap(nearest);
  };

  return (
    <section
      ref={ref}
      className={`msm ${drag != null ? "drag" : ""}`}
      style={{ height: drag ?? hs[snap] }}
      data-snap={snap}
    >
      <div
        className="hz"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        <button
          className="handle"
          onClick={() => !dragged.current && onSnap(CYCLE[snap])}
          aria-label={t("map.resize")}
        />
        <div className="mhead">{head}</div>
      </div>
      <div className="mbody">{children}</div>
    </section>
  );
}
