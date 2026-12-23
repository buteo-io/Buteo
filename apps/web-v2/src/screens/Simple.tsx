import { useTranslation } from "react-i18next";
import { useData } from "../data";
import { ApiNotReady } from "../components/ApiNotReady";
import { SubHeader } from "../components/bits";
import { Icon } from "../components/Icon";

export function Alarms() {
  const { t } = useTranslation();
  return (
    <section className="screen">
      <SubHeader to="/me" />
      <div className="empty-ill">
        <div className="glyph">
          <Icon name="bell" />
        </div>
        <span className="concept">{t("alarms.soonLong")}</span>
        <h1 className="title">{t("alarms.title")}</h1>
        <p className="lead">{t("alarms.text")}</p>
      </div>
    </section>
  );
}

/** Auto-made album of a trip: designed, not served by the API yet. */
export function Story({ tripId }: { tripId: string }) {
  const { t } = useTranslation();
  const { trips } = useData();
  const trip = trips.data.find((x) => x.id === tripId);
  return (
    <section className="screen">
      <SubHeader to={`/trips/${tripId}`} />
      <div className="empty-ill">
        <div className="glyph">
          <Icon name="sparkle" />
        </div>
        <span className="concept">{t("story.concept")}</span>
        <h1 className="title">{trip?.name ?? t("trip.story")}</h1>
        <p className="lead">{t("story.text")}</p>
      </div>
      <ApiNotReady>{t("story.missing")}</ApiNotReady>
    </section>
  );
}
