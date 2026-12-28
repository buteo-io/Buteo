// The one "which Trip?" control: chosen Trips as removable chips (multi),
// a search that filters by name and date range while typing, and a
// scrollable list. Single mode replaces the choice instead of adding to it.
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Trip } from "../api";
import { tripRange } from "../lib/time";
import { Icon } from "./Icon";

export function TripPicker({
  trips,
  selected,
  onChange,
  multi = false,
}: {
  trips: Trip[];
  selected: string[];
  onChange: (ids: string[]) => void;
  multi?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [q, setQ] = useState("");
  const rows = useMemo(
    () =>
      trips.map((x) => {
        const range = tripRange(x, i18n.language) ?? t("trip.ongoing");
        return { trip: x, range, key: `${x.name} ${range}`.toLowerCase() };
      }),
    [trips, i18n.language, t],
  );
  const needle = q.trim().toLowerCase();
  const shown = needle ? rows.filter((r) => r.key.includes(needle)) : rows;
  const pick = (id: string) =>
    onChange(
      !multi
        ? [id]
        : selected.includes(id)
          ? selected.filter((y) => y !== id)
          : [...selected, id],
    );

  return (
    <div className={`tpick ${multi ? "multi" : "single"}`}>
      {multi && (
        <div className="tp-sel">
          {selected.map((id) => {
            const name = trips.find((x) => x.id === id)?.name ?? "…";
            return (
              <button
                key={id}
                className="chip on"
                onClick={() => pick(id)}
                aria-label={t("picker.remove", { name })}
              >
                {name} <Icon name="close" />
              </button>
            );
          })}
          {selected.length === 0 && (
            <span className="muted">{t("picker.noneYet")}</span>
          )}
        </div>
      )}
      <label className="tp-search">
        <Icon name="search" />
        <input
          type="search"
          className="inp"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("picker.search", { count: trips.length })}
          aria-label={t("picker.searchLabel")}
          autoComplete="off"
        />
      </label>
      <div
        className="tp-list"
        role={multi ? "group" : "radiogroup"}
        aria-label={t("picker.list")}
      >
        {shown.map(({ trip, range }) => {
          const on = selected.includes(trip.id);
          return (
            <button
              key={trip.id}
              className={`tp-row ${on ? "on" : ""}`}
              role={multi ? "checkbox" : "radio"}
              aria-checked={on}
              onClick={() => pick(trip.id)}
            >
              <span className="grow">
                <b>{trip.name}</b>
                <span>{range}</span>
              </span>
              <span className="tick">
                <Icon name="check" />
              </span>
            </button>
          );
        })}
        {needle && shown.length === 0 && (
          <p className="tp-empty muted">{t("picker.noMatch")}</p>
        )}
      </div>
    </div>
  );
}
