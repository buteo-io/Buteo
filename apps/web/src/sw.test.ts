import { expect, it, vi } from "vitest";
import source from "../public/sw.js?raw";

// public/sw.js replaces the old UI's service worker and must remove itself.
it("sw.js clears caches, unregisters and reloads open tabs", async () => {
  const handlers: Record<string, (e?: unknown) => void> = {};
  const client = { url: "https://x.test/trips/1", navigate: vi.fn() };
  const self = {
    addEventListener: (type: string, fn: (e?: unknown) => void) =>
      (handlers[type] = fn),
    skipWaiting: vi.fn(),
    registration: { unregister: vi.fn() },
    clients: { matchAll: vi.fn(async () => [client]) },
  };
  const caches = {
    keys: async () => ["tmv-shell-v3", "other"],
    delete: vi.fn(),
  };
  new Function("self", "caches", source)(self, caches);

  expect(handlers.fetch).toBeUndefined();
  handlers.install();
  expect(self.skipWaiting).toHaveBeenCalled();

  let done: Promise<unknown> = Promise.resolve();
  handlers.activate({ waitUntil: (p: Promise<unknown>) => (done = p) });
  await done;
  expect(caches.delete.mock.calls.map((c) => c[0])).toEqual([
    "tmv-shell-v3",
    "other",
  ]);
  expect(self.registration.unregister).toHaveBeenCalled();
  expect(client.navigate).toHaveBeenCalledWith(client.url);
});
