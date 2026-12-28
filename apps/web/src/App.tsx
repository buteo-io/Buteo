import { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AuthProvider, useAuth } from "./auth";
import { DataProvider, useCurrentTrip } from "./data";
import { Layers, UiProvider, useUi } from "./ui";
import { match, navigate, useLocation } from "./lib/router";
import { Icon } from "./components/Icon";
import { Sheet } from "./components/Sheet";
import { MenuRow } from "./components/nav";
import { Login } from "./screens/Login";
import { TripsHome } from "./screens/TripsHome";
import { TripPage } from "./screens/TripPage";
import { TripEdit } from "./screens/TripEdit";
import { ShareLinks } from "./screens/ShareLinks";
import { ShareEdit } from "./screens/ShareEdit";
import { SharePublic } from "./screens/SharePage";
import { Places } from "./screens/Places";
import { PlacePage } from "./screens/PlacePage";
import { PlaceEdit } from "./screens/PlaceEdit";
import { AllPhotos, TripPhotos } from "./screens/Photos";
import { OvernightPage } from "./screens/OvernightPage";
import { OvernightEdit } from "./screens/OvernightEdit";
import { MapTab } from "./screens/MapTab";
import { MeScreen, DevicePage, PluginPage } from "./screens/Me";
import { Settings } from "./screens/Settings";
import { Alarms, Story } from "./screens/Simple";
import { AddPhotosFlow } from "./flows/AddPhotosFlow";
import { NewPlaceFlow } from "./flows/NewPlaceFlow";
import { TripFlow } from "./flows/TripFlow";

type Tab = "trips" | "map" | "me";
type Route = [string, Tab, (p: Record<string, string>) => ReactNode];

const ROUTES: Route[] = [
  ["/", "trips", () => <TripsHome />],
  ["/trips/:id", "trips", (p) => <TripPage id={p.id} />],
  ["/trips/:id/edit", "trips", (p) => <TripEdit id={p.id} />],
  ["/trips/:id/share", "trips", (p) => <ShareLinks tripId={p.id} />],
  ["/trips/:id/share/new", "trips", (p) => <ShareEdit tripId={p.id} />],
  ["/trips/:id/story", "trips", (p) => <Story tripId={p.id} />],
  ["/trips/:id/photos", "trips", (p) => <TripPhotos id={p.id} />],
  [
    "/trips/:tripId/spots/:id",
    "trips",
    (p) => <OvernightPage tripId={p.tripId} id={p.id} />,
  ],
  [
    "/trips/:tripId/spots/:id/edit",
    "trips",
    (p) => <OvernightEdit tripId={p.tripId} id={p.id} />,
  ],
  ["/share-links/:id/edit", "trips", (p) => <ShareEdit linkId={p.id} />],
  ["/photos", "me", () => <AllPhotos />],
  ["/places", "me", () => <Places />],
  ["/places/:id", "me", (p) => <PlacePage id={p.id} />],
  ["/places/:id/edit", "me", (p) => <PlaceEdit id={p.id} />],
  ["/map", "map", () => <MapTab />],
  ["/me", "me", () => <MeScreen />],
  ["/devices/:id", "me", (p) => <DevicePage id={p.id} />],
  ["/plugins/:id", "me", (p) => <PluginPage id={p.id} />],
  ["/settings", "me", () => <Settings />],
  ["/alarms", "me", () => <Alarms />],
];

/** A Share link's page is public: no session, no navigation. */
export function App() {
  const shared = match("/share/:token", useLocation());
  if (shared)
    return (
      <div className="app">
        <UiProvider>
          <SharePublic token={shared.token} />
          <Layers />
        </UiProvider>
      </div>
    );
  return (
    <AuthProvider>
      <Root />
    </AuthProvider>
  );
}

export function Root() {
  const { me, loading, logout } = useAuth();
  return (
    <div className="app">
      <UiProvider>
        {loading ? null : me ? (
          <DataProvider me={me} logout={logout}>
            <Shell />
          </DataProvider>
        ) : (
          <Login />
        )}
      </UiProvider>
    </div>
  );
}

function Shell() {
  const { t } = useTranslation();
  const path = useLocation();
  const { open } = useUi();
  let screen: ReactNode = null;
  let tab: Tab | null = null;
  for (const [pattern, routeTab, render] of ROUTES) {
    const params = match(pattern, path);
    if (params) {
      screen = render(params);
      tab = routeTab;
      break;
    }
  }
  // Phones: the trip page has its own bottom action bar instead.
  const immersive = !!match("/trips/:id", path);
  return (
    <>
      <main className="view">
        {screen ?? (
          <section className="screen">
            <p className="lead">{t("common.notFound")}</p>
          </section>
        )}
      </main>
      <nav className={`tabbar ${immersive ? "immersive" : ""}`}>
        <div className="nav-brand" aria-hidden="true">
          <img
            className="mark"
            src={`${import.meta.env.BASE_URL}buteo-pwa-192.png`}
            alt=""
          />
          Buteo
        </div>
        <button
          className={`tab ${tab === "trips" ? "on" : ""}`}
          onClick={() => navigate("/")}
        >
          <Icon name="trips" />
          <span>{t("nav.trips")}</span>
        </button>
        <button
          className={`tab ${tab === "map" ? "on" : ""}`}
          onClick={() => navigate("/map")}
        >
          <Icon name="map" />
          <span>{t("nav.map")}</span>
        </button>
        <button
          className="tab-plus"
          aria-label={t("plus.title")}
          onClick={() => open((close) => <PlusSheet close={close} />)}
        >
          <Icon name="plus" />
          <span aria-hidden="true">{t("plus.title")}</span>
        </button>
        <button
          className={`tab ${tab === "me" ? "on" : ""}`}
          onClick={() => navigate("/me")}
        >
          <Icon name="user" />
          <span>{t("nav.me")}</span>
        </button>
      </nav>
      <Layers />
    </>
  );
}

/** The big "+": quick actions. */
function PlusSheet({ close }: { close: () => void }) {
  const { t } = useTranslation();
  const { open } = useUi();
  const now = useCurrentTrip();
  const then = (render: (c: () => void) => ReactNode) => {
    close();
    open(render);
  };
  return (
    <Sheet onClose={close}>
      <h2>{t("plus.title")}</h2>
      <p className="lead">
        {now ? t("plus.toTrip", { name: now.name }) : t("plus.what")}
      </p>
      {/* No Trip context here: the flow asks where the photos go. */}
      <MenuRow
        icon="photo"
        title={t("plus.addPhotos")}
        sub={t("plus.addPhotosSub")}
        onClick={() => then((c) => <AddPhotosFlow onClose={c} />)}
      />
      <MenuRow
        icon="pin"
        title={t("plus.newPlace")}
        sub={t("plus.newPlaceSub")}
        onClick={() => then((c) => <NewPlaceFlow onClose={c} />)}
      />
      {now ? (
        <MenuRow
          icon="share"
          title={t("plus.share")}
          sub={t("plus.shareSub")}
          onClick={() => (close(), navigate(`/trips/${now.id}/share`))}
        />
      ) : (
        <MenuRow
          icon="play"
          title={t("plus.startTrip")}
          sub={t("plus.startTripSub")}
          onClick={() => then((c) => <TripFlow mode="start" onClose={c} />)}
        />
      )}
      <MenuRow
        icon="calendar"
        title={t("plus.pastTrip")}
        sub={t("plus.pastTripSub")}
        onClick={() => then((c) => <TripFlow mode="past" onClose={c} />)}
      />
      {now && (
        <MenuRow
          icon="play"
          title={t("plus.newTrip")}
          sub={t("plus.newTripSub", { name: now.name })}
          onClick={() => then((c) => <TripFlow mode="start" onClose={c} />)}
        />
      )}
    </Sheet>
  );
}
