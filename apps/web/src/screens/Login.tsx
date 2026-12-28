import { FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth";
import { errorMessage } from "../lib/format";

export function Login() {
  const { t } = useTranslation();
  const { login } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await login(email, password);
    } catch (e: unknown) {
      setErr(errorMessage(e) || t("auth.loginFailed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="screen no-tabs">
      <form onSubmit={submit}>
        <div className="empty-ill login-head">
          <img
            className="eagle"
            src={`${import.meta.env.BASE_URL}buteo-pwa-512.png`}
            alt=""
          />
          <h1 className="title">Buteo</h1>
          <p className="lead">{t("auth.tagline")}</p>
        </div>
        {err && (
          <p className="form-err" role="alert">
            {err}
          </p>
        )}
        <label className="field">
          <span className="sr-only">{t("auth.email")}</span>
          <input
            className="inp"
            type="email"
            autoComplete="username"
            placeholder={t("auth.email")}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </label>
        <label className="field">
          <span className="sr-only">{t("auth.password")}</span>
          <input
            className="inp"
            type="password"
            autoComplete="current-password"
            placeholder={t("auth.password")}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        <button className="btn" disabled={busy}>
          {busy ? t("auth.signingIn") : t("auth.signIn")}
        </button>
      </form>
    </section>
  );
}
