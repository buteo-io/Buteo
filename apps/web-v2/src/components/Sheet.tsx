import { ReactNode, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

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
  useEffect(() => {
    const r = requestAnimationFrame(() => setShown(true));
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(r);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);
  return (
    <div className={`layer sheet-layer ${shown ? "open" : ""}`}>
      <div className="scrim" onClick={onClose} />
      <div className="msheet" role="dialog" aria-modal="true">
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
