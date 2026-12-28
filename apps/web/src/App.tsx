import { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AuthProvider, useAuth } from "./auth";
import { DataProvider, useCurrentTrip } from "./data";
import { Layers, UiProvider, useUi } from "./ui";
import { match, navigate, useLocation } from "./lib/router";
import { Icon } from "./components/Icon";
import { Sheet } from "./components/Sheet";
import { MenuRow } from "./components/bits";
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

type Route = [string, (p: Record<string, string>) => ReactNode];

const ROUTES: Route[] = [
  ["/", () => <TripsHome />],
  ["/trips/:id", (p) => <TripPage id={p.id} />],
  ["/trips/:id/edit", (p) => <TripEdit id={p.id} />],
  ["/trips/:id/share", (p) => <ShareLinks tripId={p.id} />],
  ["/trips/:id/share/new", (p) => <ShareEdit tripId={p.id} />],
  ["/trips/:id/story", (p) => <Story tripId={p.id} />],
  ["/trips/:id/photos", (p) => <TripPhotos id={p.id} />],
  [
    "/trips/:tripId/spots/:id",
    (p) => <OvernightPage tripId={p.tripId} id={p.id} />,
  ],
  [
    "/trips/:tripId/spots/:id/edit",
    (p) => <OvernightEdit tripId={p.tripId} id={p.id} />,
  ],
  ["/share-links/:id/edit", (p) => <ShareEdit linkId={p.id} />],
  ["/photos", () => <AllPhotos />],
  ["/places", () => <Places />],
  ["/places/:id", (p) => <PlacePage id={p.id} />],
  ["/places/:id/edit", (p) => <PlaceEdit id={p.id} />],
  ["/map", () => <MapTab />],
  ["/me", () => <MeScreen />],
  ["/devices/:id", (p) => <DevicePage id={p.id} />],
  ["/plugins/:id", (p) => <PluginPage id={p.id} />],
  ["/settings", () => <Settings />],
  ["/alarms", () => <Alarms />],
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
  for (const [pattern, render] of ROUTES) {
    const params = match(pattern, path);
    if (params) {
      screen = render(params);
      break;
    }
  }
  const onMap = path.startsWith("/map");
  const onTrips =
    path === "/" ||
    path.startsWith("/trips") ||
    path.startsWith("/share-links");
  const onMe =
    /^\/(me|devices|plugins|places|photos|settings|alarms)(\/|$)/.test(path);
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
          className={`tab ${onTrips ? "on" : ""}`}
          onClick={() => navigate("/")}
        >
          <Icon name="trips" />
          <span>{t("nav.trips")}</span>
        </button>
        <button
          className={`tab ${onMap ? "on" : ""}`}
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
          className={`tab ${onMe ? "on" : ""}`}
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
