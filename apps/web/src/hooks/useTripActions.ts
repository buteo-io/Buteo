import { useTranslation } from "react-i18next";
import { Trip } from "../api";
import { useData } from "../data";
import { navigate } from "../lib/router";
import { useUi } from "../ui";

export function useEndTrip() {
  const { t } = useTranslation();
  const { trips } = useData();
  const { confirm, toast, fail } = useUi();
  return async (trip: Trip) => {
    const ok = await confirm({
      title: t("trip.endTitle", { name: trip.name }),
      text: t("trip.endText"),
      yes: t("trip.end"),
    });
    if (!ok) return;
    try {
      await trips.end(trip.id);
      toast(t("trip.ended", { name: trip.name }));
    } catch (e: unknown) {
      fail(e);
    }
  };
}

export function useDeleteTrip() {
  const { t } = useTranslation();
  const { trips } = useData();
  const { confirm, toast, fail } = useUi();
  return async (trip: Trip) => {
    const ok = await confirm({
      title: t("trip.deleteTitle", { name: trip.name }),
      text: t("trip.deleteText"),
      yes: t("trip.delete"),
      danger: true,
    });
    if (!ok) return;
    try {
      await trips.remove(trip.id);
      navigate("/", true);
      toast(t("trip.deleted"));
    } catch (e: unknown) {
      fail(e);
    }
  };
}
