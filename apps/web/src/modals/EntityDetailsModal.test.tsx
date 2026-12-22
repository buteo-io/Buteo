import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { EntityDetailsModal } from "./EntityDetailsModal";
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
  it("renders thumbnails from the given media URL (public share)", () => {
    const { container } = render(
      <EntityDetailsModal
        state={{ type: "place", place }}
        trips={[]}
        onClose={() => {}}
        getMediaUrl={(id) => `/api/share/tok/media/${id}`}
      />,
    );
    expect(
      container.querySelector(".media-item img")?.getAttribute("src"),
    ).toBe("/api/share/tok/media/med_1");
  });
});
