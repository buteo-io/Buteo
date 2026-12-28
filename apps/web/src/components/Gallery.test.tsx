import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Media } from "../api";
import i18n from "../i18n";
import { Layers, UiProvider } from "../ui";
import { PhotoStrip, ScreenPhotos } from "./photos";
import { Gallery, Shot } from "./Gallery";

const shot = (id: string, caption?: string): Shot => ({
  id,
  media_type: "image",
  taken_at: null,
  caption,
});

const show = (media: Shot[], start = 0, onClose = () => {}) =>
  render(
    <UiProvider>
      <Gallery
        media={media}
        start={start}
        url={(id) => `/m/${id}`}
        onClose={onClose}
      />
    </UiProvider>,
  );

// jsdom has no PointerEvent; a MouseEvent carries clientX just the same.
window.PointerEvent ??= MouseEvent as typeof PointerEvent;

const counter = () => screen.getByText(/^\d+ \/ \d+$/).textContent;
const key = (k: string) =>
  act(() => void fireEvent.keyDown(window, { key: k }));

describe("Gallery", () => {
  beforeEach(() => i18n.changeLanguage("en"));

  it("shows the local Capture time", () => {
    show([{ ...shot("m1"), taken_at: "2026-01-14T13:30:00Z" }]);
    const time = screen.getByTitle("Capture time");
    expect(time).toHaveAttribute("datetime", "2026-01-14T13:30:00Z");
    expect(time).toHaveTextContent(
      new Date("2026-01-14T13:30:00Z").toLocaleString("en"),
    );
  });

  it("shows nothing without a Capture time", () => {
    show([shot("m1")]);
    expect(screen.queryByTitle("Capture time")).not.toBeInTheDocument();
  });

  it("steps with ← / →, wraps around and closes on Esc", async () => {
    const onClose = vi.fn();
    show([shot("a", "Lake"), shot("b", "Bay")], 0, onClose);
    expect(counter()).toBe("1 / 2");
    expect(screen.getByText("Lake")).toBeInTheDocument();
    await key("ArrowRight");
    expect(counter()).toBe("2 / 2");
    expect(screen.getByText("Bay")).toBeInTheDocument();
    await key("ArrowRight");
    expect(counter()).toBe("1 / 2");
    await key("ArrowLeft");
    expect(counter()).toBe("2 / 2");
    await key("Escape");
    expect(onClose).toHaveBeenCalled();
  });

  it("steps on a swipe and jumps from the filmstrip", async () => {
    show([shot("a"), shot("b"), shot("c")]);
    const stage = screen.getByTestId("stage");
    await act(() => {
      fireEvent.pointerDown(stage, { clientX: 300 });
      fireEvent.pointerUp(stage, { clientX: 100 });
    });
    expect(counter()).toBe("2 / 3");
    await act(() => {
      fireEvent.pointerDown(stage, { clientX: 100 });
      fireEvent.pointerUp(stage, { clientX: 300 });
    });
    expect(counter()).toBe("1 / 3");
    fireEvent.click(screen.getByRole("button", { name: "Photo 3" }));
    expect(counter()).toBe("3 / 3");
  });

  it("does not step on a cancelled swipe", async () => {
    show([shot("a"), shot("b")]);
    const stage = screen.getByTestId("stage");
    await act(() => {
      fireEvent.pointerDown(stage, { clientX: 300 });
      fireEvent.pointerCancel(stage, { clientX: 0 });
    });
    expect(counter()).toBe("1 / 2");
  });

  it("leaves Escape to the open Remove sheet", async () => {
    const onClose = vi.fn();
    render(
      <UiProvider>
        <Gallery
          media={[shot("a")]}
          start={0}
          url={(id) => `/m/${id}`}
          onClose={onClose}
          onDelete={async () => {}}
        />
        <Layers />
      </UiProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove photo" }));
    await key("Escape");
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByText("Remove this photo or video?")).toBeNull();
  });
});

describe("PhotoStrip", () => {
  beforeEach(() => i18n.changeLanguage("en"));
  const media = (p: string, n: number) =>
    Array.from({ length: n }, (_, i) => ({
      id: `${p}${i}`,
      media_type: "image",
    })) as Media[];

  it("steps through every photo of the screen, incl. those behind +N", async () => {
    const lake = media("l", 3);
    const bay = media("b", 10);
    const shots = [...lake, ...bay].map((m) => ({ ...m, caption: m.id }));
    render(
      <UiProvider>
        <ScreenPhotos shots={shots}>
          <PhotoStrip media={lake} caption="Lake" />
          <PhotoStrip media={bay} caption="Bay" max={4} />
        </ScreenPhotos>
        <Layers />
      </UiProvider>,
    );
    // The Bay strip shows 4 of 10: the 4th says +6.
    const more = screen.getByRole("button", { name: "Bay, 6 more" });
    expect(more).toHaveTextContent("+6");
    fireEvent.click(more);
    expect(counter()).toBe("7 / 13");
    for (let k = 0; k < 6; k++) await key("ArrowRight");
    // b9: hidden behind +6.
    expect(counter()).toBe("13 / 13");
    expect(screen.getByText("b9")).toBeInTheDocument();
    await key("ArrowRight");
    expect(screen.getByText("l0")).toBeInTheDocument();
  });

  it("without ScreenPhotos, steps through its own photos", () => {
    render(
      <UiProvider>
        <PhotoStrip media={media("x", 3)} caption="Lake" />
        <Layers />
      </UiProvider>,
    );
    fireEvent.click(screen.getAllByRole("button", { name: "Lake" })[1]);
    expect(counter()).toBe("2 / 3");
  });

  it("captions its own photos with their date", () => {
    const taken = new Date(2026, 1, 25, 18).toISOString();
    render(
      <UiProvider>
        <PhotoStrip
          media={[{ ...media("x", 1)[0], taken_at: taken, created_at: taken }]}
          caption="Lake"
        />
        <Layers />
      </UiProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Lake" }));
    expect(screen.getByText("Lake · Wed, Feb 25")).toBeInTheDocument();
  });
});
