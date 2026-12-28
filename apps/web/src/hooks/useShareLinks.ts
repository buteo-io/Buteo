import { useCallback, useMemo } from "react";
import { api, ShareLink, ShareLinkBody } from "../api";
import { useResource } from "./useResource";

/** Share links of the current user. Loads on mount; `onError` receives load
 *  failures (mutations throw to the caller instead). update and remove wait
 *  for the refetch, so callers see the new list. `rememberToken` keeps a new
 *  link's token, which the API shows only once. */
export function useShareLinks(
  rememberToken: (linkId: string, token: string) => void,
  onError?: (msg: string) => void,
) {
  const { data, loading, reload } = useResource("shareLinks", api.shareLinks, {
    initial: [] as ShareLink[],
    onError,
  });

  const create = useCallback(
    async (body: ShareLinkBody) => {
      const created = await api.createShareLink(body);
      rememberToken(created.id, created.token);
      // Not awaited: the caller may still copy the token, which browsers only
      // allow shortly after the click.
      void reload();
      return created;
    },
    [rememberToken, reload],
  );

  const update = useCallback(
    async (id: string, body: Partial<ShareLinkBody>) => {
      const updated = await api.updateShareLink(id, body);
      await reload();
      return updated;
    },
    [reload],
  );

  const remove = useCallback(
    async (id: string) => {
      await api.deleteShareLink(id);
      await reload();
    },
    [reload],
  );

  // Rotating issues a new token (shown once), so return the secret to the caller.
  const rotate = useCallback(
    async (id: string) => {
      const rotated = await api.rotateShareLink(id);
      void reload();
      return rotated;
    },
    [reload],
  );

  return useMemo(
    () => ({ data, loading, reload, create, update, remove, rotate }),
    [data, loading, reload, create, update, remove, rotate],
  );
}
