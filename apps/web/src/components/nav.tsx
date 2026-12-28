// Navigation building blocks of the Calm design.
import { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { back } from "../lib/router";
import { Icon, IconName } from "./Icon";

export function MenuRow({
  icon,
  title,
  sub,
  onClick,
  danger,
}: {
  icon: IconName;
  title: ReactNode;
  sub?: ReactNode;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button className={`menu-row ${danger ? "danger" : ""}`} onClick={onClick}>
      <i>
        <Icon name={icon} />
      </i>
      <span>
        <b>{title}</b>
        {sub && <span>{sub}</span>}
      </span>
    </button>
  );
}

export function BackButton({
  glass,
  to = "/",
}: {
  glass?: boolean;
  to?: string;
}) {
  const { t } = useTranslation();
  return (
    <button
      className={`round ${glass ? "glass" : ""}`}
      onClick={() => back(to)}
      aria-label={t("common.back")}
    >
      <Icon name="back" />
    </button>
  );
}

/** Header of a sub screen: back on the left, optional action on the right. */
export function SubHeader({
  to,
  children,
}: {
  to?: string;
  children?: ReactNode;
}) {
  return (
    <header className="top sub">
      <BackButton to={to} />
      {children}
    </header>
  );
}
