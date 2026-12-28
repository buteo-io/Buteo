import {
  createContext,
  useContext,
  useEffect,
  useState,
  ReactNode,
} from "react";
import { api, Language, Me } from "./api";
import i18n from "./i18n";

type Ctx = {
  me: Me | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  /** Switches the UI at once, then saves it to the account. */
  setLanguage: (language: Language) => Promise<void>;
};

const AuthCtx = createContext<Ctx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  // The account's choice wins over this browser's saved one; an account
  // without one keeps what it sees, so its share links default to that.
  useEffect(() => {
    if (!me) return;
    if (me.language) void i18n.changeLanguage(me.language);
    else
      api.setLanguage(i18n.resolvedLanguage as Language).then(setMe, () => {}); // retried on the next load
  }, [me]);

  useEffect(() => {
    (async () => {
      // Cookie either exists (server returns Me) or doesn't (401 -> null).
      try {
        setMe(await api.me());
      } catch {
        setMe(null);
      }
      setLoading(false);
    })();
  }, []);

  const login = async (email: string, password: string) => {
    await api.login(email, password);
    setMe(await api.me());
  };
  const logout = async () => {
    try {
      await api.logout();
    } catch {
      // ignore — we still drop local state
    }
    setMe(null);
  };
  const setLanguage = async (language: Language) => {
    await i18n.changeLanguage(language);
    setMe(await api.setLanguage(language));
  };

  return (
    <AuthCtx.Provider value={{ me, loading, login, logout, setLanguage }}>
      {children}
    </AuthCtx.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): Ctx {
  const c = useContext(AuthCtx);
  if (!c) throw new Error("AuthProvider missing");
  return c;
}
