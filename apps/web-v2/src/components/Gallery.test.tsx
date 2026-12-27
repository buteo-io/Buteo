import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import i18n from "../i18n";
import { UiProvider } from "../ui";
import { Gallery } from "./Gallery";

const show = (taken_at: string | null) =>
  render(
    <UiProvider>
      <Gallery
        media={[{ id: "m1", media_type: "image", taken_at }]}
        start={0}
        url={(id) => `/m/${id}`}
        onClose={() => {}}
      />
    </UiProvider>,
  );

describe("Gallery", () => {
  beforeEach(() => i18n.changeLanguage("en"));

  it("shows the local Capture time", () => {
    show("2026-01-14T13:30:00Z");
    const time = screen.getByTitle("Capture time");
    expect(time).toHaveAttribute("datetime", "2026-01-14T13:30:00Z");
    expect(time).toHaveTextContent(
      new Date("2026-01-14T13:30:00Z").toLocaleString("en"),
    );
  });

  it("shows nothing without a Capture time", () => {
    show(null);
    expect(screen.queryByTitle("Capture time")).not.toBeInTheDocument();
  });
});
