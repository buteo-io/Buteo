import { useTranslation } from "react-i18next";
import { api, ShareLink } from "../api";
import { useData } from "../data";
import { useUi } from "../ui";
import { ApiNotReady } from "../components/ApiNotReady";
import { MenuRow, SubHeader } from "../components/bits";
import { Icon } from "../components/Icon";
import { Sheet } from "../components/Sheet";
import { ShareFlow } from "../flows/ShareFlow";
import { navigate } from "../lib/router";
import { PublicPreview } from "./PublicPreview";

export const shareUrl = (token: string) =>
  `${window.location.origin}/share/${token}`;

/** Facts of a link in plain words. */
export function useLinkFacts() {
  const { t } = useTranslation();
  return (
    l: Pick<ShareLink, "delay_hours" | "blur_meters"> & {
      has_password?: boolean;
    },
  ) => [
    l.delay_hours === 0
      ? t("share.rightAway")
      : l.delay_hours % 24 === 0
        ? t("share.daysLater", { count: l.delay_hours / 24 })
        : t("share.hoursLater", { count: l.delay_hours }),
    l.blur_meters > 0
      ? t("share.roughArea", { m: l.blur_meters })
      : t("share.exact"),
    l.has_password ? t("share.withPassword") : t("share.noPassword"),
  ];
}

/** Copies a link. The API shows a token only once, so without one from this
 *  session the link gets a new token and the old URL stops working. */
export function useCopyLink() {
  const { t } = useTranslation();
  const { tokens, rememberToken, shareLinks } = useData();
  const { confirm, toast, fail } = useUi();
  return async (link: ShareLink) => {
    let token = tokens[link.id];
    try {
      if (!token) {
        const ok = await confirm({
          title: t("share.newTokenTitle"),
          text: t("share.newTokenText"),
          yes: t("share.copyNew"),
        });
        if (!ok) return;
        token = (await shareLinks.rotate(link.id)).token;
        rememberToken(link.id, token);
      }
      await navigator.clipboard.writeText(shareUrl(token));
      toast(t("share.copied"));
    } catch (e: unknown) {
      fail(e);
    }
  };
}

export function ShareLinks({ tripId }: { tripId: string }) {
  const { t } = useTranslation();
  const { trips, shareLinks, tokens } = useData();
  const { open, toast, fail } = useUi();
  const facts = useLinkFacts();
  const copy = useCopyLink();
  const trip = trips.data.find((x) => x.id === tripId);
  const links = shareLinks.data.filter((l) => l.trip_id === tripId);
  if (!trip) return <section className="screen" />;

  const preview = (link?: ShareLink) => {
    const l = link ?? links.find((x) => tokens[x.id]) ?? links[0];
    open((c) => (
      <PublicPreview token={l ? tokens[l.id] : undefined} onClose={c} />
    ));
  };
  const toggle = async (l: ShareLink, on: boolean) => {
    try {
      await api.updateShareLink(l.id, { is_active: on });
      await shareLinks.reload();
      toast(
        on
          ? t("share.isOn", { name: l.name })
          : t("share.isOff", { name: l.name }),
      );
    } catch (e: unknown) {
      fail(e);
    }
  };

  return (
    <section className="screen">
      <SubHeader to={`/trips/${tripId}`}>
        <button className="link" onClick={() => preview()}>
          <Icon name="eye" /> {t("share.preview")}
        </button>
      </SubHeader>
      <h1 className="title">{t("share.title")}</h1>
      <p className="lead mb">{trip.name}</p>
      <div className="promise">
        <p>{t("share.promise")}</p>
        <div className="scale">
          <span>{t("share.you")}</span>
          <span className="ln" />
          <span>{t("share.familyLater")}</span>
        </div>
      </div>
      {links.length === 0 && (
        <p className="lead empty-text">{t("share.none")}</p>
      )}
      {links.map((l) => (
        <div key={l.id} className={`link-card ${l.is_active ? "" : "off"}`}>
          <div className="h">
            <b>{l.name}</b>
            <input
              type="checkbox"
              className="switch"
              checked={l.is_active}
              onChange={(e) => toggle(l, e.target.checked)}
              aria-label={t("share.onOff", { name: l.name })}
            />
          </div>
          {l.description && <div className="muted small">{l.description}</div>}
          <div className="facts">
            {facts(l).map((f) => (
              <span key={f}>{f}</span>
            ))}
          </div>
          <div className="btns">
            <button className="btn sm tint" onClick={() => copy(l)}>
              <Icon name="copy" /> {t("share.copy")}
            </button>
            <button className="btn sm soft" onClick={() => preview(l)}>
              <Icon name="eye" /> {t("share.previewShort")}
            </button>
            <button
              className="btn sm soft"
              onClick={() => open((c) => <LinkMore link={l} close={c} />)}
              aria-label={t("common.more")}
            >
              <Icon name="more" />
            </button>
          </div>
        </div>
      ))}
      <button
        className="btn mt"
        onClick={() => open((c) => <ShareFlow tripId={tripId} onClose={c} />)}
      >
        <Icon name="plus" /> {t("share.new")}
      </button>
    </section>
  );
}

export function useDeleteLink() {
  const { t } = useTranslation();
  const { shareLinks } = useData();
  const { confirm, toast, fail } = useUi();
  return async (l: ShareLink) => {
    if (
      !(await confirm({
        title: t("share.deleteTitle", { name: l.name }),
        text: t("share.deleteText"),
        yes: t("share.delete"),
        danger: true,
      }))
    )
      return false;
    try {
      await api.deleteShareLink(l.id);
      await shareLinks.reload();
      toast(t("share.deleted"));
      return true;
    } catch (e: unknown) {
      fail(e);
      return false;
    }
  };
}

function LinkMore({ link, close }: { link: ShareLink; close: () => void }) {
  const { t } = useTranslation();
  const facts = useLinkFacts();
  const copy = useCopyLink();
  const del = useDeleteLink();
  return (
    <Sheet onClose={close}>
      <h2>{link.name}</h2>
      <p className="lead">{facts(link).join(" · ")}</p>
      <MenuRow
        icon="edit"
        title={t("share.edit")}
        sub={t("share.editSub")}
        onClick={() => (close(), navigate(`/share-links/${link.id}/edit`))}
      />
      <MenuRow
        icon="copy"
        title={t("share.copy")}
        onClick={() => (close(), copy(link))}
      />
      <MenuRow
        danger
        icon="trash"
        title={t("share.delete")}
        sub={t("share.deleteSub")}
        onClick={() => (close(), del(link))}
      />
      <ApiNotReady>{t("share.views")}</ApiNotReady>
    </Sheet>
  );
}
