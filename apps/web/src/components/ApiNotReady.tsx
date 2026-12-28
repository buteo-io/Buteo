import { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "./Icon";

/** Marks a designed element the existing API can't serve yet. `children`
 *  may say what is missing; nothing is faked. */
export function ApiNotReady({ children }: { children?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="api-not-ready" role="note">
      <Icon name="info" />
      <span>
        <b>{t("apiNotReady")}</b>
        {children && <span className="why">{children}</span>}
      </span>
    </div>
  );
}
