// Avatar menu: devices, Places, export, alarms, plugins, settings, sign out.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, Position } from "../api";
import { useData } from "../data";
import { useUi } from "../ui";
import { ApiNotReady } from "../components/ApiNotReady";
import { BackButton, SubHeader } from "../components/bits";
import { Icon, IconName } from "../components/Icon";
import { AddDeviceFlow } from "../flows/AddDeviceFlow";
import { ExportFlow } from "../flows/ExportFlow";
import { pluginRegistry } from "../plugins/registry";
import { navigate } from "../lib/router";
import { ago, isLive } from "../lib/time";
import { FixDetails } from "./MapTab";

export function useSignOut() {
  const { t } = useTranslation();
  const { logout } = useData();
  const { confirm } = useUi();
  return async () => {
    if (
      await confirm({
        title: t("me.signOutTitle"),
        text: t("me.signOutText"),
        yes: t("me.signOut"),
      })
    ) {
      await logout();
      navigate("/", true);
    }
  };
}

function Row({
  icon,
  label,
  value,
  onClick,
  danger,
}: {
  icon: IconName;
  label: string;
  value?: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button className={`row ${danger ? "danger" : ""}`} onClick={onClick}>
      <Icon name={icon} />
      <span className="grow">
        <b>{label}</b>
      </span>
      {value && <span className="val">{value}</span>}
      {!danger && (
        <span className="chev">
          <Icon name="chev" />
        </span>
      )}
    </button>
  );
}

export function MeScreen() {
  const { t, i18n } = useTranslation();
  const { me, devices, places } = useData();
  const { open } = useUi();
  const signOut = useSignOut();
  const plugins = pluginRegistry.getTabs();
  return (
    <section className="screen">
      <div className="profile">
        <div className="avatar">{me.email[0]?.toUpperCase()}</div>
        <h1 className="title2">{t("me.you")}</h1>
        <p className="muted">{me.email}</p>
      </div>
      <h2 className="sec first">{t("me.devices")}</h2>
      <div className="group">
        {devices.map((d) => (
          <button
            key={d.id}
            className="row"
            onClick={() => navigate(`/devices/${d.id}`)}
          >
            <span className="catdot soft">
              <Icon name="tracker" />
            </span>
            <span className="grow">
              <b>{d.name}</b>
              <span>
                {isLive(d.last_seen_at)
                  ? t("device.live")
                  : t("device.lastSeen")}
                {d.last_seen_at
                  ? ` · ${ago(d.last_seen_at, i18n.language)}`
                  : ""}
              </span>
            </span>
            <span className={`ldot ${isLive(d.last_seen_at) ? "on" : ""}`} />
            <span className="chev">
              <Icon name="chev" />
            </span>
          </button>
        ))}
        <button
          className="row"
          onClick={() => open((c) => <AddDeviceFlow onClose={c} />)}
        >
          <span className="catdot accent">
            <Icon name="plus" />
          </span>
          <span className="grow">
            <b className="accent-text">{t("device.add")}</b>
            <span>{t("device.addSub")}</span>
          </span>
        </button>
      </div>
      <div className="group">
        <Row
          icon="pin"
          label={t("places.title")}
          value={String(places.data.length)}
          onClick={() => navigate("/places")}
        />
        <Row
          icon="photo"
          label={t("allPhotos.title")}
          onClick={() => navigate("/photos")}
        />
        <Row
          icon="download"
          label={t("export.title")}
          onClick={() => open((c) => <ExportFlow onClose={c} />)}
        />
        <Row
          icon="bell"
          label={t("alarms.title")}
          value={t("alarms.soon")}
          onClick={() => navigate("/alarms")}
        />
        {plugins.map((p) => (
          <Row
            key={p.id}
            icon="plug"
            label={p.label}
            onClick={() => navigate(`/plugins/${p.id}`)}
          />
        ))}
        {plugins.length === 0 && (
          <Row
            icon="plug"
            label={t("me.plugins")}
            value={t("me.pluginsNone")}
            onClick={() => navigate("/plugins/none")}
          />
        )}
      </div>
      <div className="group">
        <Row
          icon="gear"
          label={t("settings.title")}
          onClick={() => navigate("/settings")}
        />
        <Row
          icon="sparkle"
          label={t("me.welcome")}
          onClick={() => open((c) => <AddDeviceFlow welcome onClose={c} />)}
        />
      </div>
      <div className="group">
        <Row danger icon="out" label={t("me.signOut")} onClick={signOut} />
      </div>
    </section>
  );
}

export function DevicePage({ id }: { id: string }) {
  const { t, i18n } = useTranslation();
  const { devices, setDeviceId, setMap } = useData();
  const { open } = useUi();
  const d = devices.find((x) => x.id === id);
  const [fix, setFix] = useState<Position | null>(null);
  useEffect(() => {
    api
      .latest(id)
      .then(setFix)
      .catch(() => {});
  }, [id]);
  if (!d) return <section className="screen" />;
  return (
    <section className="screen">
      <SubHeader to="/me" />
      <div className="empty-ill">
        <div className="glyph">
          <Icon name="tracker" />
        </div>
        <h1 className="title">{d.name}</h1>
      </div>
      <div className="group">
        <div className="row">
          <span className={`ldot ${isLive(d.last_seen_at) ? "on" : ""}`} />
          <span className="grow">
            <b>
              {isLive(d.last_seen_at)
                ? t("device.liveNow")
                : t("device.notLive")}
            </b>
            <span>
              {d.last_seen_at
                ? t("device.lastSeenAgo", {
                    when: ago(d.last_seen_at, i18n.language),
                  })
                : t("device.noFix")}
            </span>
          </span>
        </div>
      </div>
      <ApiNotReady>{t("device.renameMissing")}</ApiNotReady>
      <div className="stack mt">
        <button
          className="btn"
          onClick={() => (
            setDeviceId(id),
            setMap({ mode: "live", sel: null }),
            navigate("/map")
          )}
        >
          <Icon name="map" /> {t("device.showOnMap")}
        </button>
        <button
          className="btn soft"
          onClick={() =>
            open((c) => <FixDetails device={d} fix={fix} close={c} />)
          }
        >
          {t("device.technical")}
        </button>
      </div>
    </section>
  );
}

export function PluginPage({ id }: { id: string }) {
  const { t } = useTranslation();
  const plugin = pluginRegistry.getTabs().find((p) => p.id === id);
  return (
    <section className="screen">
      <header className="top sub">
        <BackButton to="/me" />
      </header>
      <h1 className="title mb">{plugin?.label ?? t("me.plugins")}</h1>
      {plugin ? (
        plugin.panel
      ) : (
        <div className="empty-ill">
          <div className="glyph">
            <Icon name="plug" />
          </div>
          <p className="lead">{t("me.pluginsText")}</p>
        </div>
      )}
    </section>
  );
}
