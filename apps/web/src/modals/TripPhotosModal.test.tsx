import { describe, it, expect, vi, beforeAll } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import i18n from "../i18n";

const geo = { lat: 50, lon: 10 };
const TRIP = "trp_1";
vi.mock("../utils/tripPhotos", () => ({
  readGeoTag: async (f: File) => (f.name.startsWith("gps") ? geo : null),
  // Already stored on the server: names containing "old".
  knownPhotos: async (tripId: string, photos: { file: File }[]) =>
    new Set(
      photos
        .map((p) => p.file)
        .filter((f) => tripId === TRIP && f.name.includes("old")),
    ),
}));

import { TripPhotosModal } from "./TripPhotosModal";

const file = (name: string) => new File(["x"], name, { type: "image/jpeg" });

beforeAll(async () => {
  await i18n.changeLanguage("en");
  URL.createObjectURL = () => "blob:x";
  URL.revokeObjectURL = () => {};
});

describe("TripPhotosModal", () => {
  it("warns once about photos without location and uploads only the rest", async () => {
    const onUpload = vi.fn().mockResolvedValue(undefined);
    const gps = file("gps.jpg");
    render(
      <TripPhotosModal
        tripId={TRIP}
        tripName="Norway"
        files={[gps, file("a.jpg"), file("b.jpg")]}
        onClose={() => {}}
        onUpload={onUpload}
      />,
    );
    expect(await screen.findAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "2 photos have no location",
    );
    fireEvent.click(screen.getByRole("button", { name: "Upload 1 photo" }));
    await waitFor(() =>
      expect(onUpload).toHaveBeenCalledWith([gps], expect.any(Function)),
    );
  });

  it("removes a photo from the upload and recounts the warning", async () => {
    const onUpload = vi.fn().mockResolvedValue(undefined);
    const gps1 = file("gps1.jpg");
    render(
      <TripPhotosModal
        tripId={TRIP}
        tripName="Norway"
        files={[gps1, file("gps2.jpg"), file("a.jpg")]}
        onClose={() => {}}
        onUpload={onUpload}
      />,
    );
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Remove a.jpg" }));
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove gps2.jpg" }));
    fireEvent.click(screen.getByRole("button", { name: "Upload 1 photo" }));
    await waitFor(() =>
      expect(onUpload).toHaveBeenCalledWith([gps1], expect.any(Function)),
    );
  });

  it("uploads videos unchecked: the server reads their location", async () => {
    const onUpload = vi.fn().mockResolvedValue(undefined);
    const gps = file("gps.jpg");
    const clip = new File(["x"], "IMG_0001.MOV", { type: "video/quicktime" });
    render(
      <TripPhotosModal
        tripId={TRIP}
        tripName="Norway"
        files={[gps, clip]}
        onClose={() => {}}
        onUpload={onUpload}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Upload 2 photos" }),
    );
    expect(screen.queryByRole("alert")).toBeNull();
    await waitFor(() =>
      expect(onUpload).toHaveBeenCalledWith([gps, clip], expect.any(Function)),
    );
  });

  it("closes when the last photo is removed", async () => {
    const onClose = vi.fn();
    render(
      <TripPhotosModal
        tripId={TRIP}
        tripName="Norway"
        files={[file("a.jpg")]}
        onClose={onClose}
        onUpload={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove a.jpg" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("opens a photo large; Escape closes only the large view", async () => {
    const onClose = vi.fn();
    render(
      <TripPhotosModal
        tripId={TRIP}
        tripName="Norway"
        files={[file("gps.jpg"), file("a.jpg")]}
        onClose={onClose}
        onUpload={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "View a.jpg" }));
    expect(screen.getByText("2 / 2")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByText("2 / 2")).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
  });

  it("shows upload progress as n of m", async () => {
    let progress: (n: number, m: number) => void = () => {};
    let finish: () => void = () => {};
    const onUpload = vi.fn((_photos, onProgress) => {
      progress = onProgress;
      return new Promise<void>((r) => (finish = r));
    });
    render(
      <TripPhotosModal
        tripId={TRIP}
        tripName="Norway"
        files={[file("gps1.jpg"), file("gps2.jpg")]}
        onClose={() => {}}
        onUpload={onUpload}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Upload 2 photos" }),
    );
    await waitFor(() => expect(onUpload).toHaveBeenCalled());
    act(() => progress(1, 2));
    expect(screen.getByRole("button", { name: "Uploading 1 of 2…" }));
    act(() => progress(2, 2));
    expect(screen.getByRole("button", { name: "Uploading 2 of 2…" }));
    await act(async () => finish());
  });

  it("marks already uploaded photos and leaves them out of the upload", async () => {
    const onUpload = vi.fn().mockResolvedValue(undefined);
    const fresh = file("gps-new.jpg");
    render(
      <TripPhotosModal
        tripId={TRIP}
        tripName="Norway"
        files={[file("gps-old.jpg"), fresh]}
        onClose={() => {}}
        onUpload={onUpload}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Upload 1 photo" }),
    );
    expect(
      screen.getAllByRole("img", { name: "Already uploaded" }),
    ).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
    await waitFor(() =>
      expect(onUpload).toHaveBeenCalledWith([fresh], expect.any(Function)),
    );
  });

  it("disables upload when no photo has a location", async () => {
    render(
      <TripPhotosModal
        tripId={TRIP}
        tripName="Norway"
        files={[file("a.jpg")]}
        onClose={() => {}}
        onUpload={vi.fn()}
      />,
    );
    await screen.findByRole("alert");
    expect(
      screen.getByRole("button", { name: "Nothing to upload" }),
    ).toBeDisabled();
  });
});
