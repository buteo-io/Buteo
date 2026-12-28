import { useTranslation } from "react-i18next";
import { Language } from "../api";
import { useAuth } from "../auth";
import { useData } from "../data";
import { useUi } from "../ui";
import { ApiNotReady } from "../components/ApiNotReady";
import { SubHeader } from "../components/bits";
import { Icon } from "../components/Icon";
import { Theme } from "../hooks/useTheme";
import { useSignOut } from "./Me";

export function Settings() {
  const { t, i18n } = useTranslation();
  const { me } = useData();
  const { theme, setTheme, fail } = useUi();
  const { setLanguage } = useAuth();
  const signOut = useSignOut();
  const lang = i18n.language.startsWith("de") ? "de" : "en";
  return (
    <section className="screen">
      <SubHeader to="/me" />
      <h1 className="title mb">{t("settings.title")}</h1>
      <div className="field">
        <span>{t("settings.language")}</span>
        <div className="seg">
          {(
            [
              ["en", "English"],
              ["de", "Deutsch"],
            ] as [Language, string][]
          ).map(([v, label]) => (
            <button
              key={v}
              className={lang === v ? "on" : ""}
              onClick={() => setLanguage(v).catch(fail)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <span>{t("settings.appearance")}</span>
        <div className="seg">
          {(["light", "dark", "system"] as Theme[]).map((v) => (
            <button
              key={v}
              className={theme === v ? "on" : ""}
              onClick={() => setTheme(v)}
            >
              {t(`settings.${v}`)}
            </button>
          ))}
        </div>
      </div>
      <h2 className="sec">{t("settings.account")}</h2>
      <div className="group">
        <div className="row">
          <Icon name="mail" />
          <span className="grow">
            <b>{t("settings.email")}</b>
            <span>{me.email}</span>
          </span>
        </div>
        <div className="row">
          <Icon name="edit" />
          <span className="grow">
            <b>{t("settings.changeEmail")}</b>
            <ApiNotReady />
          </span>
        </div>
        <div className="row">
          <Icon name="key" />
          <span className="grow">
            <b>{t("settings.changePassword")}</b>
            <ApiNotReady />
          </span>
        </div>
      </div>
      <div className="group">
        <button className="row danger" onClick={signOut}>
          <Icon name="out" />
          <span className="grow">
            <b>{t("me.signOut")}</b>
          </span>
        </button>
      </div>
      <p className="muted tiny center-text mt">
        {t("settings.footer", { host: window.location.host })}
      </p>
    </section>
  );
}
