import { useCallback, useMemo } from "react";
import { api, Place, Media } from "../api";
import { useResource } from "./useResource";

/** The user's places. Loads on mount; `onError` receives load failures
 *  (mutations throw to the caller instead). */
export function usePlaces(onError?: (msg: string) => void) {
  const { data, loading, reload, setData } = useResource("places", api.places, {
    initial: [] as Place[],
    onError,
  });

  const create = useCallback(
    async (body: Omit<Place, "id">) => {
      const created = await api.createPlace(body);
      setData((cur) => [created, ...cur]);
      return created;
    },
    [setData],
  );

  const update = useCallback(
    async (id: string, body: Omit<Place, "id">) => {
      const updated = await api.updatePlace(id, body);
      setData((cur) => cur.map((p) => (p.id === id ? updated : p)));
      return updated;
    },
    [setData],
  );

  const remove = useCallback(
    async (id: string) => {
      await api.deletePlace(id);
      setData((cur) => cur.filter((p) => p.id !== id));
    },
    [setData],
  );

  // Media is uploaded by the place modal itself; mirror it locally.
  const setMedia = useCallback(
    (placeId: string, media: Media[]) => {
      setData((cur) =>
        cur.map((p) => (p.id === placeId ? { ...p, media } : p)),
      );
    },
    [setData],
  );

  return useMemo(
    () => ({ data, loading, reload, create, update, remove, setMedia }),
    [data, loading, reload, create, update, remove, setMedia],
  );
}
