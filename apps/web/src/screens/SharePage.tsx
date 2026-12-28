// The Share link page: what people with a link see. Public and login-free
// at /share/:token; the owner previews a link with the same page.
import { FormEvent, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, PublicShare } from "../api";
import { Icon } from "../components/Icon";
import { SharePage } from "../components/SharePreview";
import { useResource } from "../hooks/useResource";

/** The public route: password gate if the link has one, then the page. */
export function SharePublic({ token }: { token: string }) {
  const { t } = useTranslation();
  const [locked, setLocked] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const { data, reload } = useResource(token, () => api.publicShare(token), {
    initial: null as PublicShare | null,
    onError: (msg) =>
      msg === "PASSWORD_REQUIRED"
        ? setLocked(true)
        : setErr(t("sharePage.notFound")),
  });

  const unlock = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.unlockShare(token, password);
      setErr(null);
      void reload();
    } catch {
      setErr(t("sharePage.wrongPassword"));
    }
  };
  const urls = useMemo(
    () => ({
      thumb: (id: string) => api.shareMediaThumb(token, id),
      full: (id: string) => api.shareMedia(token, id),
    }),
    [token],
  );

  if (data) return <SharePage data={data} urls={urls} />;
  return (
    <div className="share">
      <form className="share-gate" onSubmit={unlock}>
        <div className="empty-ill">
          <div className="glyph">
            <Icon name={locked ? "lock" : "share"} />
          </div>
          {locked && <p className="lead">{t("sharePage.locked")}</p>}
        </div>
        {err && (
          <p className="form-err" role="alert">
            {err}
          </p>
        )}
        {locked && (
          <>
            <label className="field">
              <input
                className="inp"
                type="password"
                autoComplete="current-password"
                aria-label={t("auth.password")}
                placeholder={t("auth.password")}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <button className="btn">{t("sharePage.open")}</button>
          </>
        )}
      </form>
    </div>
  );
}
