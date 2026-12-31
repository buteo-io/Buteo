import { ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

// Open sheets, oldest first: Escape closes only the top one.
const stack: object[] = [];

/** Modal bottom sheet; the scrim, the grab bar and Escape close it. */
export function Sheet({
  onClose,
  children,
}: {
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [shown, setShown] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // Taken at first render, before an autoFocus inside takes focus.
  const [before] = useState(() => document.activeElement as HTMLElement | null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const me = {};
    stack.push(me);
    // shortcut: focus moves in and back, but Tab can still leave the sheet; add a trap if keyboard users need it.
    if (!box.current?.contains(document.activeElement)) box.current?.focus();
    const r = requestAnimationFrame(() => setShown(true));
    const onKey = (e: KeyboardEvent) =>
      e.key === "Escape" && stack.at(-1) === me && close.current();
    window.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(r);
      window.removeEventListener("keydown", onKey);
      stack.splice(stack.indexOf(me), 1);
      before?.focus?.();
    };
  }, [before]);
  return (
    <div className={`layer sheet-layer ${shown ? "open" : ""}`}>
      <div className="scrim" onClick={onClose} />
      <div
        className="msheet"
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        ref={box}
      >
        <button
          className="grab"
          onClick={onClose}
          aria-label={t("common.close")}
        />
        {children}
      </div>
    </div>
  );
}
