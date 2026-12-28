import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import type { Trip } from "../api";
import i18n from "../i18n";
import { TripPicker } from "./TripPicker";

// 60 Trips: "Trip 0" … "Trip 59", one per month from Jan 2021.
const trips: Trip[] = Array.from({ length: 60 }, (_, i) => ({
  id: `t${i}`,
  device_id: "d1",
  name: `Trip ${i}`,
  description: null,
  started_at: new Date(Date.UTC(2021, i, 3, 8)).toISOString(),
  ended_at: new Date(Date.UTC(2021, i, 9, 18)).toISOString(),
}));
trips[7].name = "Lofoten";

function Harness({ multi, start }: { multi?: boolean; start: string[] }) {
  const [ids, setIds] = useState(start);
  return (
    <>
      <TripPicker
        trips={trips}
        selected={ids}
        onChange={setIds}
        multi={multi}
      />
      <output>{ids.join(",")}</output>
    </>
  );
}

const rows = () => screen.queryAllByRole("radio");
const type = (v: string) =>
  act(
    () =>
      void fireEvent.change(screen.getByRole("searchbox"), {
        target: { value: v },
      }),
  );
const chosen = () => screen.getByRole("status").textContent;

describe("TripPicker", () => {
  beforeEach(() => i18n.changeLanguage("en"));

  it("lists 50+ Trips and filters by name while typing", async () => {
    render(<Harness start={[]} />);
    expect(rows()).toHaveLength(60);
    await type("lofo");
    expect(rows().map((r) => r.textContent)).toEqual([
      expect.stringContaining("Lofoten"),
    ]);
    await type("nothing like this");
    expect(rows()).toHaveLength(0);
    expect(screen.getByText("No trip matches.")).toBeInTheDocument();
    await type("");
    expect(rows()).toHaveLength(60);
  });

  it("filters by the date range text", async () => {
    render(<Harness start={[]} />);
    await type("2023");
    expect(rows()).toHaveLength(12);
    expect(rows()[0]).toHaveTextContent("Trip 24");
  });

  it("multi adds and removes chips", async () => {
    render(<Harness multi start={["t1"]} />);
    expect(screen.getByRole("button", { name: "Remove Trip 1" })).toBeVisible();
    await act(
      () =>
        void fireEvent.click(screen.getByRole("checkbox", { name: /Lofoten/ })),
    );
    expect(chosen()).toBe("t1,t7");
    expect(
      screen.getByRole("button", { name: "Remove Lofoten" }),
    ).toBeVisible();
    await act(
      () =>
        void fireEvent.click(
          screen.getByRole("button", { name: "Remove Trip 1" }),
        ),
    );
    await act(
      () =>
        void fireEvent.click(screen.getByRole("checkbox", { name: /Lofoten/ })),
    );
    expect(chosen()).toBe("");
    expect(
      screen.getByText("Not in a trip yet – that’s fine."),
    ).toBeInTheDocument();
  });

  it("single mode replaces the choice and shows no chips", async () => {
    render(<Harness start={["t1"]} />);
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
    expect(screen.getByRole("radio", { name: /^Trip 1\D/ })).toBeChecked();
    await act(
      () =>
        void fireEvent.click(screen.getByRole("radio", { name: /Lofoten/ })),
    );
    expect(chosen()).toBe("t7");
    expect(screen.getByRole("radio", { name: /Lofoten/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: /^Trip 1\D/ })).not.toBeChecked();
  });
});
