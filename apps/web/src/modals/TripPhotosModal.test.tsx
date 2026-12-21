import { describe, it, expect, vi, beforeAll } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import i18n from "../i18n";

const geo = { lat: 50, lon: 10, date: new Date("2026-07-01") };
vi.mock("../utils/tripPhotos", () => ({
  readGeoTag: async (f: File) => (f.name.startsWith("gps") ? geo : null),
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
      expect(onUpload).toHaveBeenCalledWith([{ file: gps, geo }]),
    );
  });

  it("removes a photo from the upload and recounts the warning", async () => {
    const onUpload = vi.fn().mockResolvedValue(undefined);
    const gps1 = file("gps1.jpg");
    render(
      <TripPhotosModal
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
      expect(onUpload).toHaveBeenCalledWith([{ file: gps1, geo }]),
    );
  });

  it("closes when the last photo is removed", async () => {
    const onClose = vi.fn();
    render(
      <TripPhotosModal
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

  it("disables upload when no photo has a location", async () => {
    render(
      <TripPhotosModal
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
