// Tiny history router for everything under the app's base path (/v2/).
import { RefObject, useEffect, useState, useSyncExternalStore } from "react";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
const listeners = new Set<() => void>();

function subscribe(cb: () => void) {
  listeners.add(cb);
  window.addEventListener("popstate", cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("popstate", cb);
  };
}

/** Path below the base plus query, e.g. "/trips/123?x=1". */
function current(): string {
  const path = window.location.pathname.slice(BASE.length) || "/";
  return path + window.location.search;
}

export function useLocation(): string {
  return useSyncExternalStore(subscribe, current);
}

export function navigate(to: string, replace = false) {
  // `inApp` lets back() tell an in-app entry from a deep link's first page;
  // `key` names the entry for useScrollMemory.
  const state = {
    inApp: replace ? !!window.history.state?.inApp : true,
    key: Math.random().toString(36).slice(2),
  };
  if (replace) window.history.replaceState(state, "", BASE + to);
  else window.history.pushState(state, "", BASE + to);
  listeners.forEach((l) => l());
}

/** Browser back while inside the app, else replace with `fallback`. */
export function back(fallback = "/") {
  if (window.history.state?.inApp) window.history.back();
  else navigate(fallback, true);
}

/** `pattern` like "/trips/:id"; returns the params or null. */
export function match(
  pattern: string,
  path: string,
): Record<string, string> | null {
  const names: string[] = [];
  const re = new RegExp(
    "^" +
      pattern.replace(/:(\w+)/g, (_, n) => {
        names.push(n);
        return "([^/]+)";
      }) +
      "/?$",
  );
  const m = re.exec(path.split("?")[0]);
  if (!m) return null;
  return Object.fromEntries(
    names.map((n, i) => [n, decodeURIComponent(m[i + 1])]),
  );
}

export function query(path: string): URLSearchParams {
  return new URLSearchParams(path.split("?")[1] ?? "");
}

const scrolls = new Map<string, number>();

/** Remembers how far `ref` is scrolled per history entry, so Back returns to
 *  the same spot. Restores once `ready`, i.e. when the content has its height. */
export function useScrollMemory(ref: RefObject<HTMLElement>, ready: boolean) {
  // Taken at mount: by unmount the history already points at the next entry.
  const [key] = useState<string>(() => window.history.state?.key ?? "");
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || !ready) return;
    if (!restored) {
      el.scrollTop = scrolls.get(key) ?? 0;
      setRestored(true);
    }
    const save = () => scrolls.set(key, el.scrollTop);
    el.addEventListener("scroll", save, { passive: true });
    return () => el.removeEventListener("scroll", save);
  }, [ref, ready, key, restored]);
}
