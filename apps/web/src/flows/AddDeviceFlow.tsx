// Welcome + "Add a device". The API has no device registration (CLI only),
// so the flow explains the choice and stops at ApiNotReady.
import { useTranslation } from "react-i18next";
import { ApiNotReady } from "../components/ApiNotReady";
import { Choice, Flow, Step } from "../components/Flow";
import { Icon } from "../components/Icon";

type D = { kind: "tracker" | "phone" | "" };

export function AddDeviceFlow({
  welcome,
  onClose,
}: {
  welcome?: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const steps: Step<D>[] = [
    () => ({
      skip: !welcome,
      noProgress: true,
      body: (
        <div className="welcome">
          <div className="glyph accent-glyph">
            <Icon name="van" />
          </div>
          <h1>{t("onboarding.title")}</h1>
          <p className="sub">{t("onboarding.sub")}</p>
        </div>
      ),
      cta: t("onboarding.start"),
    }),
    ({ d, next }) => ({
      title: t("onboarding.what"),
      sub: t("onboarding.whatSub"),
      body: (
        <>
          <Choice
            on={d.kind === "tracker"}
            onClick={() => next({ kind: "tracker" })}
            title={t("onboarding.tracker")}
            small={t("onboarding.trackerSub")}
            icon="tracker"
          />
          <Choice
            on={d.kind === "phone"}
            onClick={() => next({ kind: "phone" })}
            title={t("onboarding.phone")}
            small={t("onboarding.phoneSub")}
            icon="phone"
          />
        </>
      ),
    }),
    ({ d }) => ({
      title:
        d.kind === "phone"
          ? t("onboarding.phoneTitle")
          : t("onboarding.trackerTitle"),
      body: (
        <>
          <ApiNotReady>{t("onboarding.missing")}</ApiNotReady>
          <p className="muted small mt">{t("onboarding.cli")}</p>
          <pre className="kv mono">
            python -m tracker_core.cli.manage create-device --email
            you@example.com --imei 123456789012345 --name "My Camper"
          </pre>
        </>
      ),
      cta: t("common.close"),
    }),
  ];
  return <Flow<D> steps={steps} initial={{ kind: "" }} onClose={onClose} />;
}
