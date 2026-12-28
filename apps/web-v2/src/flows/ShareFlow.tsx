// New Share link in four questions; "Advanced" opens every field.
import { useTranslation } from "react-i18next";
import { api, ShareLinkBody } from "../api";
import { useData } from "../data";
import { useUi } from "../ui";
import { Choice, Flow, Step } from "../components/Flow";
import { Icon } from "../components/Icon";
import { navigate } from "../lib/router";
import { setShareDraft } from "../screens/ShareEdit";
import { SharePreview } from "../screens/SharePage";
import { shareUrl } from "../screens/ShareLinks";

type D = {
  who: "family" | "friends" | "everyone";
  customName: string;
  delay: 24 | 72 | 0;
  blur: boolean;
  usePw: boolean;
  password: string;
  token: string | null;
  linkId: string | null;
  includeAll: boolean;
};
// "About 2 km around the spot", like the design.
const ROUGH_M = 2000;

export function ShareFlow({
  tripId,
  onClose,
}: {
  tripId: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { shareLinks, rememberToken } = useData();
  const { toast, fail, open } = useUi();
  const nameOf = (d: D) => d.customName.trim() || t(`shareFlow.who.${d.who}`);
  const body = (d: D): Partial<ShareLinkBody> => ({
    trip_id: tripId,
    name: nameOf(d),
    delay_hours: d.delay,
    blur_meters: d.blur ? ROUGH_M : 0,
    include_all: d.includeAll,
    ...(d.usePw && d.password ? { password: d.password } : {}),
  });

  const steps: Step<D>[] = [
    ({ d, set }) => ({
      title: t("shareFlow.whoTitle"),
      sub: t("shareFlow.whoSub"),
      body: (
        <>
          <Choice
            on={d.who === "family" && !d.customName}
            onClick={() => set({ who: "family", customName: "" })}
            title={t("shareFlow.who.family")}
            small={t("shareFlow.who.familySub")}
            icon="heart"
          />
          <Choice
            on={d.who === "friends" && !d.customName}
            onClick={() => set({ who: "friends", customName: "" })}
            title={t("shareFlow.who.friends")}
            small={t("shareFlow.who.friendsSub")}
            icon="user"
          />
          <Choice
            on={d.who === "everyone" && !d.customName}
            onClick={() => set({ who: "everyone", customName: "" })}
            title={t("shareFlow.who.everyone")}
            small={t("shareFlow.who.everyoneSub")}
            icon="globe"
          />
          <label className="field mt">
            <span>{t("shareFlow.orName")}</span>
            <input
              className="inp"
              value={d.customName}
              maxLength={200}
              placeholder={t("shareFlow.namePh")}
              onChange={(e) => set({ customName: e.target.value })}
            />
          </label>
          <div className="group mt">
            <label className="row">
              <span className="grow">
                <b>{t("shareEdit.includeAll")}</b>
                <span>{t("shareEdit.includeAllSub")}</span>
              </span>
              <input
                type="checkbox"
                className="switch"
                checked={d.includeAll}
                onChange={(e) => set({ includeAll: e.target.checked })}
              />
            </label>
          </div>
        </>
      ),
      cta: t("flow.continue"),
    }),
    ({ d, next }) => ({
      title: t("shareFlow.delayTitle"),
      sub: t("shareFlow.delaySub"),
      body: (
        <>
          <Choice
            rec
            on={d.delay === 24}
            onClick={() => next({ delay: 24 })}
            title={t("shareFlow.delay24")}
            small={t("shareFlow.delay24Sub")}
            icon="clock"
          />
          <Choice
            on={d.delay === 72}
            onClick={() => next({ delay: 72 })}
            title={t("shareFlow.delay72")}
            small={t("shareFlow.delay72Sub")}
            icon="calendar"
          />
          <Choice
            on={d.delay === 0}
            onClick={() => next({ delay: 0 })}
            title={t("shareFlow.delay0")}
            small={t("shareFlow.delay0Sub")}
            icon="locate"
          />
        </>
      ),
    }),
    ({ d, next }) => ({
      title: t("shareFlow.exactTitle"),
      sub: t("shareFlow.exactSub"),
      body: (
        <>
          <Choice
            rec
            on={d.blur}
            onClick={() => next({ blur: true })}
            title={t("shareFlow.rough")}
            small={t("shareFlow.roughSub")}
            icon="blur"
          />
          <Choice
            on={!d.blur}
            onClick={() => next({ blur: false })}
            title={t("shareFlow.exact")}
            small={t("shareFlow.exactSpotSub")}
            icon="pin"
          />
        </>
      ),
    }),
    ({ d, set }) => ({
      title: t("shareFlow.pwTitle"),
      sub: t("shareFlow.pwSub"),
      body: (
        <>
          <Choice
            on={!d.usePw}
            onClick={() => set({ usePw: false })}
            title={t("shareFlow.noPw")}
            small={t("shareFlow.noPwSub")}
            icon="globe"
          />
          <Choice
            on={d.usePw}
            onClick={() => set({ usePw: true })}
            title={t("shareFlow.usePw")}
            icon="lock"
          />
          {d.usePw && (
            <label className="field">
              <input
                className="inp xl"
                type="password"
                autoFocus
                aria-label={t("auth.password")}
                placeholder={t("auth.password")}
                maxLength={256}
                value={d.password}
                onChange={(e) => set({ password: e.target.value })}
              />
            </label>
          )}
        </>
      ),
      cta: t("shareFlow.create"),
      disabled: d.usePw && !d.password,
      onNext: async () => {
        if (d.token) return;
        // "All" Places and Overnight spots: the API stores explicit ids.
        const [places, spots] = await Promise.all([
          api.tripPlaces(tripId),
          api.tripOvernightSpots(tripId),
        ]);
        const created = await api.createShareLink({
          share_started_at: null,
          share_ended_at: null,
          description: null,
          is_active: true,
          ...body(d),
          place_ids: places.map((p) => p.id),
          overnight_spot_ids: spots.map((s) => s.id),
        } as ShareLinkBody);
        rememberToken(created.id, created.token);
        void shareLinks.reload();
        set({ token: created.token, linkId: created.id });
      },
    }),
    ({ d }) => ({
      final: true,
      body: (
        <>
          <div className="done-mark">
            <Icon name="check" />
          </div>
          <h1>{t("shareFlow.done")}</h1>
          <p className="sub">
            {d.delay === 0
              ? t("shareFlow.seeLive")
              : t("shareFlow.seeLater", { count: d.delay / 24 })}
            {d.blur ? t("shareFlow.andRough") : ""}
            {d.usePw ? t("shareFlow.andPw") : ""}
          </p>
          {d.token && (
            <div className="urlbox">
              <Icon name="share" />
              <span>{shareUrl(d.token)}</span>
            </div>
          )}
          <div className="stack mt">
            <button
              className="btn tint"
              disabled={!d.linkId}
              onClick={() =>
                open((c) => <SharePreview linkId={d.linkId!} onClose={c} />)
              }
            >
              <Icon name="eye" /> {t("share.preview")}
            </button>
          </div>
        </>
      ),
      cta: (
        <button
          className="btn"
          onClick={() =>
            navigator.clipboard
              .writeText(shareUrl(d.token!))
              .then(
                () => (
                  toast(t("share.copied")),
                  onClose(),
                  navigate(`/trips/${tripId}/share`)
                ),
                fail,
              )
          }
        >
          <Icon name="copy" /> {t("share.copy")}
        </button>
      ),
    }),
  ];

  return (
    <Flow
      steps={steps}
      initial={{
        who: "family",
        customName: "",
        delay: 24,
        blur: true,
        usePw: false,
        password: "",
        token: null,
        linkId: null,
        includeAll: true,
      }}
      onClose={onClose}
      onDone={() => navigate(`/trips/${tripId}/share`)}
      advanced={(d) => {
        setShareDraft(body(d));
        navigate(`/trips/${tripId}/share/new`);
      }}
    />
  );
}
