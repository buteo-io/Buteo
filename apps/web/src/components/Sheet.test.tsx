import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Device, Position } from "../api";
import i18n from "../i18n";
import { Layers, UiProvider, useUi } from "../ui";
import { FixDetails } from "./FixDetails";
import { Sheet } from "./Sheet";

// Real keys go to the focused element and bubble up to window.
const escape = () =>
  act(() => void fireEvent.keyDown(document.activeElement!, { key: "Escape" }));

function Opener() {
  const { open, confirm } = useUi();
  return (
    <button
      onClick={() =>
        open((close) => (
          <Sheet onClose={close}>
            <h2>Below</h2>
            <button onClick={() => confirm({ title: "Sure?", yes: "Yes" })}>
              Ask
            </button>
          </Sheet>
        ))
      }
    >
      Open
    </button>
  );
}

describe("Sheet", () => {
  beforeEach(() => i18n.changeLanguage("en"));

  it("Escape closes only the top sheet, then focus goes back", async () => {
    render(
      <UiProvider>
        <Opener />
        <Layers />
      </UiProvider>,
    );
    const opener = screen.getByRole("button", { name: "Open" });
    opener.focus();
    await act(() => void fireEvent.click(opener));
    await act(() => void fireEvent.click(screen.getByText("Ask")));
    expect(screen.getByText("Sure?")).toBeInTheDocument();
    await escape();
    expect(screen.queryByText("Sure?")).toBeNull();
    expect(screen.getByText("Below")).toBeInTheDocument();
    await escape();
    expect(screen.queryByText("Below")).toBeNull();
    expect(opener).toHaveFocus();
  });
});

describe("FixDetails", () => {
  const device: Device = { id: "d1", imei: "123", name: "Camper" } as Device;
  const pos: Position = {
    id: 1,
    time_id: "2026-01-14T13:30:00Z",
    lon: 10.12345,
    lat: 60.54321,
    altitude: 100,
    speed: 50,
    satellites: 9,
  };
  let latest: Position | null = null;

  beforeEach(async () => {
    await i18n.changeLanguage("en");
    vi.useFakeTimers();
    latest = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(latest), { status: 200 })),
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("opened before the first fix, shows it once it arrives", async () => {
    function Open() {
      const { open } = useUi();
      return (
        <button
          onClick={() => open((c) => <FixDetails device={device} close={c} />)}
        >
          Details
        </button>
      );
    }
    render(
      <UiProvider>
        <Open />
        <Layers />
      </UiProvider>,
    );
    await act(() => void fireEvent.click(screen.getByText("Details")));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByText("No position yet")).toBeInTheDocument();
    latest = pos;
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(screen.getByText("60.54321, 10.12345")).toBeInTheDocument();
  });
});
