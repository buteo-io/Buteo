// Tiny history router for everything under the app's base path (/v2/).
import { useSyncExternalStore } from "react";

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
  // `inApp` lets back() tell an in-app entry from a deep link's first page.
  const state = { inApp: replace ? !!window.history.state?.inApp : true };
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
