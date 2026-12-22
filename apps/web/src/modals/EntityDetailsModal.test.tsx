import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { EntityDetailsModal } from "./EntityDetailsModal";
import { GalleryModal } from "./GalleryModal";
import type { Place } from "../api";

const place: Place = {
  id: "plc_1",
  name: "Camp",
  notes: null,
  lon: 10,
  lat: 50,
  place_category: "Camping",
  trip_ids: [],
  media: [
    {
      id: "med_1",
      filename_original: "",
      media_type: "image",
      mime_type: "image/jpeg",
      size_bytes: 0,
      created_at: "",
    },
  ],
};

describe("EntityDetailsModal", () => {
  it("renders lazy grid thumbnails from the given thumb URL (public share)", () => {
    const { container } = render(
      <EntityDetailsModal
        state={{ type: "place", place }}
        trips={[]}
        onClose={() => {}}
        getMediaUrl={(id) => `/api/share/tok/media/${id}`}
        getThumbUrl={(id) => `/api/share/tok/media/${id}/thumb`}
      />,
    );
    const img = container.querySelector(".media-item img");
    expect(img?.getAttribute("src")).toBe("/api/share/tok/media/med_1/thumb");
    expect(img?.getAttribute("loading")).toBe("lazy");
  });

  it("defaults to the owner thumb URL", () => {
    const { container } = render(
      <EntityDetailsModal
        state={{ type: "place", place }}
        trips={[]}
        onClose={() => {}}
      />,
    );
    expect(
      container.querySelector(".media-item img")?.getAttribute("src"),
    ).toBe("/api/media/med_1/thumb");
  });

  it("falls back to a given media URL when no thumb URL is given", () => {
    const { container } = render(
      <EntityDetailsModal
        state={{ type: "place", place }}
        trips={[]}
        onClose={() => {}}
        getMediaUrl={(id) => `blob:${id}`}
      />,
    );
    expect(
      container.querySelector(".media-item img")?.getAttribute("src"),
    ).toBe("blob:med_1");
  });
});

describe("GalleryModal", () => {
  it("shows the full-size media URL", () => {
    const { container } = render(
      <GalleryModal
        media={place.media!}
        initialIdx={0}
        getMediaUrl={(id) => `/api/share/tok/media/${id}`}
        onClose={() => {}}
      />,
    );
    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "/api/share/tok/media/med_1",
    );
  });
});
