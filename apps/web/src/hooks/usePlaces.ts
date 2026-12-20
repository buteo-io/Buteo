import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, Place, PlaceMedia } from "../api";
import { errorMessage } from "../utils/format";

/** The user's places. Loads on mount; `onError` receives load failures
 *  (mutations throw to the caller instead). */
export function usePlaces(onError?: (msg: string) => void) {
  const [data, setData] = useState<Place[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onErrorRef.current = onError;
  });

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api.places());
      setError(null);
    } catch (e: unknown) {
      setError(errorMessage(e));
      onErrorRef.current?.(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const create = useCallback(async (body: Omit<Place, "id">) => {
    const created = await api.createPlace(body);
    setData((cur) => [created, ...cur]);
    return created;
  }, []);

  const update = useCallback(async (id: string, body: Omit<Place, "id">) => {
    const updated = await api.updatePlace(id, body);
    setData((cur) => cur.map((p) => (p.id === id ? updated : p)));
    return updated;
  }, []);

  const remove = useCallback(async (id: string) => {
    await api.deletePlace(id);
    setData((cur) => cur.filter((p) => p.id !== id));
  }, []);

  // Media is uploaded by the place modal itself; mirror it locally.
  const setMedia = useCallback((placeId: string, media: PlaceMedia[]) => {
    setData((cur) => cur.map((p) => (p.id === placeId ? { ...p, media } : p)));
  }, []);

  return useMemo(
    () => ({ data, loading, error, reload, create, update, remove, setMedia }),
    [data, loading, error, reload, create, update, remove, setMedia],
  );
}
