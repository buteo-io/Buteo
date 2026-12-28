// The Map tab's draggable sheet: closed / peek / half / full. Tapping the
// handle cycles, dragging snaps to the nearest height, the corner button
// closes it and a pill brings it back.
import { ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "./Icon";

export type Snap = "closed" | "peek" | "half" | "full";
const CYCLE: Record<Snap, Snap> = {
  closed: "peek",
  peek: "half",
  half: "full",
  full: "peek",
};

/** Sheet heights for a container `h` pixels tall (tab bar excluded). */
export function snapHeights(h: number): Record<Snap, number> {
  return {
    closed: 0,
    peek: 132,
    half: Math.round(h * 0.46),
    full: Math.max(h - 110, 200),
  };
}

export function BottomSheet({
  snap,
  onSnap,
  onInsets,
  head,
  children,
}: {
  snap: Snap;
  onSnap: (s: Snap) => void;
  /** Pixels of map the sheet and the tab bar under it cover, per snap. */
  onInsets?: (px: Record<Snap, number>) => void;
  head: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const [hs, setHs] = useState(() => snapHeights(700));
  const [below, setBelow] = useState(0);
  const start = useRef<{ y: number; h: number; moved: boolean } | null>(null);
  const dragged = useRef(false);

  useEffect(() => {
    const el = ref.current;
    const parent = el?.parentElement;
    if (!el || !parent) return;
    // The sheet sits on the tab bar: its CSS `bottom` is the tab bar height.
    const measure = () => {
      const bottom = parseFloat(getComputedStyle(el).bottom) || 0;
      setBelow(bottom);
      setHs(snapHeights(parent.clientHeight - bottom));
    };
    measure();
    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(measure)
        : null;
    ro?.observe(parent);
    return () => ro?.disconnect();
  }, []);

  useEffect(
    () =>
      onInsets?.({
        closed: below,
        peek: hs.peek + below,
        half: hs.half + below,
        full: hs.full + below,
      }),
    [hs, below, onInsets],
  );

  const onDown = (e: React.PointerEvent) => {
    if ((e.target as Element).closest(".mhead button, .mhead select, .msm-x"))
      return;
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
    if (s.moved) setDrag(Math.max(0, Math.min(hs.full + 20, s.h + dy)));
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
    <>
      <section
        ref={ref}
        className={`msm ${drag != null ? "drag" : ""}`}
        style={{ height: drag ?? hs[snap] }}
        data-snap={snap}
        aria-hidden={snap === "closed" && drag == null}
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
          <button
            className="msm-x round"
            onClick={() => onSnap("closed")}
            aria-label={t("map.hidePanel")}
          >
            <Icon name="down" />
          </button>
          <div className="mhead">{head}</div>
        </div>
        <div className="mbody">{children}</div>
      </section>
      {snap === "closed" && drag == null && (
        <button className="msm-open" onClick={() => onSnap("peek")}>
          <Icon name="down" />
          {t("map.showPanel")}
        </button>
      )}
    </>
  );
}
