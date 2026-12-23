// App-wide UI services: toast, error, confirm sheet and overlay layers
// (sheets and one-question-per-screen flows sit above the current screen).
import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { Sheet } from "./components/Sheet";
import { errorMessage } from "./lib/format";
import { useTheme, Theme } from "./hooks/useTheme";

type ConfirmOpts = {
  title: string;
  text?: string;
  yes: string;
  danger?: boolean;
};

type Ui = {
  toast: (msg: string) => void;
  fail: (e: unknown) => void;
  confirm: (o: ConfirmOpts) => Promise<boolean>;
  /** Shows `render(close)` above the current screen until it calls close. */
  open: (render: (close: () => void) => ReactNode) => void;
  closeAll: () => void;
  theme: Theme;
  setTheme: (t: Theme) => void;
};

const UiCtx = createContext<Ui | null>(null);
type Layer = { id: number; node: ReactNode };
const LayersCtx = createContext<Layer[]>([]);

export function UiProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { theme, setTheme } = useTheme();
  const [layers, setLayers] = useState<Layer[]>([]);
  const [msg, setMsg] = useState<{ text: string; err: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const nextId = useRef(1);
  useEffect(() => () => clearTimeout(timer.current), []);

  const show = useCallback((text: string, err: boolean) => {
    setMsg({ text, err });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setMsg(null), err ? 6000 : 2400);
  }, []);
  const toast = useCallback((text: string) => show(text, false), [show]);
  const fail = useCallback((e: unknown) => show(errorMessage(e), true), [show]);

  const open = useCallback((render: (close: () => void) => ReactNode) => {
    const id = nextId.current++;
    const close = () => setLayers((ls) => ls.filter((l) => l.id !== id));
    setLayers((ls) => [...ls, { id, node: render(close) }]);
  }, []);
  const closeAll = useCallback(() => setLayers([]), []);

  const confirm = useCallback(
    (o: ConfirmOpts) =>
      new Promise<boolean>((resolve) =>
        open((close) => {
          const done = (ok: boolean) => {
            close();
            resolve(ok);
          };
          return (
            <Sheet onClose={() => done(false)}>
              <h2>{o.title}</h2>
              {o.text && <p className="lead">{o.text}</p>}
              <div className="stack">
                <button
                  className={`btn ${o.danger ? "red" : ""}`}
                  onClick={() => done(true)}
                >
                  {o.yes}
                </button>
                <button className="btn soft" onClick={() => done(false)}>
                  {t("common.cancel")}
                </button>
              </div>
            </Sheet>
          );
        }),
      ),
    [open, t],
  );

  const value = useMemo(
    () => ({ toast, fail, confirm, open, closeAll, theme, setTheme }),
    [toast, fail, confirm, open, closeAll, theme, setTheme],
  );

  return (
    <UiCtx.Provider value={value}>
      <LayersCtx.Provider value={layers}>{children}</LayersCtx.Provider>
      {msg && (
        <div
          className={`toast ${msg.err ? "err" : ""}`}
          role={msg.err ? "alert" : "status"}
          onClick={() => setMsg(null)}
        >
          {msg.text}
        </div>
      )}
    </UiCtx.Provider>
  );
}

/** Where opened sheets and flows render: inside DataProvider, so they can use it. */
export function Layers() {
  return useContext(LayersCtx).map((l) => <div key={l.id}>{l.node}</div>);
}

// eslint-disable-next-line react-refresh/only-export-components
export function useUi(): Ui {
  const c = useContext(UiCtx);
  if (!c) throw new Error("UiProvider missing");
  return c;
}
