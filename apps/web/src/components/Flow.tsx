// One question per screen. A step is a function of the flow's data that says
// what to show; it may skip itself. `next(patch)` merges answers and moves on.
import { ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Icon, IconName } from "./Icon";
import { errorMessage } from "../lib/format";

export type FlowApi<D> = {
  d: D;
  set: (patch: Partial<D>) => void;
  next: (patch?: Partial<D>) => void;
  close: () => void;
};

export type StepView = {
  skip?: boolean;
  title?: ReactNode;
  sub?: ReactNode;
  body?: ReactNode;
  /** Button label for "next", a custom footer, or none (answer = tap). */
  cta?: ReactNode;
  /** May block moving on (false) or throw to show an error. */
  onNext?: () => boolean | void | Promise<boolean | void>;
  final?: boolean;
  noProgress?: boolean;
  disabled?: boolean;
};

export type Step<D> = (f: FlowApi<D>) => StepView;

type Props<D> = {
  steps: Step<D>[];
  initial: D;
  onDone?: (d: D) => void;
  onClose: () => void;
  /** Shows an "Advanced" button that leaves the flow with the answers so far. */
  advanced?: (d: D) => void;
};

export function Flow<D>({
  steps,
  initial,
  onDone,
  onClose,
  advanced,
}: Props<D>) {
  const { t } = useTranslation();
  const [d, setD] = useState(initial);
  const dRef = useRef(initial);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [dir, setDir] = useState<"fwd" | "back" | "">("");

  useEffect(() => {
    const r = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(r);
  }, []);

  const set = (patch: Partial<D>) => {
    dRef.current = { ...dRef.current, ...patch };
    setD(dRef.current);
  };
  // Steps are pure, so they can be asked about skipping with any data.
  const skipped = (i: number, data: D) =>
    !!steps[i]({ d: data, set, next: () => {}, close: onClose }).skip;
  const move = (from: number, by: 1 | -1, data: D) => {
    let j = from + by;
    while (j >= 0 && j < steps.length && skipped(j, data)) j += by;
    return j;
  };
  const [i, setI] = useState(() => move(-1, 1, initial));

  const next = (patch?: Partial<D>) => {
    if (patch) set(patch);
    const j = move(i, 1, dRef.current);
    if (j >= steps.length) {
      onClose();
      onDone?.(dRef.current);
      return;
    }
    setErr(null);
    setDir("fwd");
    setI(j);
  };
  const api: FlowApi<D> = { d, set, next, close: onClose };
  const step = steps[i]?.(api);
  if (!step) return null;

  const visible = steps.map((_, k) => k).filter((k) => !skipped(k, d));
  const pos = visible.indexOf(i);
  const first = pos === 0 || step.final;

  const goNext = async () => {
    if (!step.onNext) return next();
    setBusy(true);
    setErr(null);
    try {
      if ((await step.onNext()) !== false) next();
    } catch (e: unknown) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const goBack = () => {
    if (step.final) return next();
    const j = move(i, -1, d);
    if (j < 0) return onClose();
    setErr(null);
    setDir("back");
    setI(j);
  };

  return (
    <div
      className={`layer flow-layer ${shown ? "open" : ""}`}
      role="dialog"
      aria-modal="true"
    >
      <div className="flow-head">
        <button
          className="round"
          onClick={goBack}
          aria-label={first ? t("common.close") : t("common.back")}
        >
          <Icon name={(first ? "close" : "back") as IconName} />
        </button>
        <div className="progress">
          {!step.noProgress &&
            visible.length > 1 &&
            visible.map((k, n) => (
              <i key={k} className={n <= pos ? "on" : ""} />
            ))}
        </div>
        {advanced && !step.final && (
          <button
            className="adv"
            onClick={() => (onClose(), advanced(dRef.current))}
          >
            {t("flow.advanced")}
          </button>
        )}
        {!first && (
          <button
            className="round"
            onClick={onClose}
            aria-label={t("common.close")}
          >
            <Icon name="close" />
          </button>
        )}
      </div>
      <div key={i} className={`flow-body ${dir ? "in-" + dir : ""}`}>
        {step.title && <h1>{step.title}</h1>}
        {step.sub && <p className="sub">{step.sub}</p>}
        {step.body}
      </div>
      {(step.cta || err) && (
        <div className="flow-foot">
          {err && (
            <p className="flow-err" role="alert">
              {err}
            </p>
          )}
          {typeof step.cta === "string" ? (
            <button
              className="btn"
              onClick={goNext}
              disabled={busy || step.disabled}
            >
              {busy ? t("common.saving") : step.cta}
            </button>
          ) : (
            step.cta
          )}
        </div>
      )}
    </div>
  );
}

/** A big tappable answer; `on` marks the current one. */
export function Choice({
  on,
  onClick,
  title,
  small,
  icon,
  rec,
}: {
  on?: boolean;
  onClick: () => void;
  title: ReactNode;
  small?: ReactNode;
  icon?: IconName;
  rec?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <button
      className={`choice ${on ? "on" : ""}`}
      onClick={onClick}
      aria-pressed={!!on}
    >
      {icon && (
        <span className="ico">
          <Icon name={icon} />
        </span>
      )}
      <span className="t">
        {rec && <span className="rec">{t("flow.recommended")}</span>}
        <b>{title}</b>
        {small && <small>{small}</small>}
      </span>
      {on && <Icon name="check" />}
    </button>
  );
}

/** A checkbox row for multi-select lists. */
export function Check({
  on,
  onClick,
  label,
  sub,
}: {
  on: boolean;
  onClick: () => void;
  label: ReactNode;
  sub?: ReactNode;
}) {
  return (
    <button
      className={`check ${on ? "on" : ""}`}
      onClick={onClick}
      role="checkbox"
      aria-checked={on}
    >
      <span className="box">
        <Icon name="check" />
      </span>
      <span className="grow">
        <b>{label}</b>
        {sub && <span className="muted small block">{sub}</span>}
      </span>
    </button>
  );
}
