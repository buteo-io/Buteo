import { useRef } from "react";
import { act, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { navigate, useScrollMemory } from "./router";

function Page({ ready = true }: { ready?: boolean }) {
  const ref = useRef<HTMLElement>(null);
  useScrollMemory(ref, ready);
  return <section ref={ref} data-testid="page" />;
}

const scrollTo = (el: HTMLElement, y: number) => {
  el.scrollTop = y;
  el.dispatchEvent(new Event("scroll"));
};

describe("useScrollMemory", () => {
  it("restores the scroll of a history entry when it comes back", () => {
    act(() => navigate("/trips/a"));
    const first = render(<Page />);
    scrollTo(first.getByTestId("page"), 1200);
    first.unmount();

    // A new page starts at the top.
    act(() => navigate("/places/p"));
    const other = render(<Page />);
    expect(other.getByTestId("page").scrollTop).toBe(0);
    other.unmount();

    // Back: the browser restores the old entry's state.
    act(() => window.history.back());
    return new Promise<void>((done) =>
      window.addEventListener(
        "popstate",
        () => {
          const again = render(<Page ready={false} />);
          expect(again.getByTestId("page").scrollTop).toBe(0);
          again.rerender(<Page ready />);
          expect(again.getByTestId("page").scrollTop).toBe(1200);
          done();
        },
        { once: true },
      ),
    );
  });

  it("starts a fresh visit of the same path at the top", () => {
    act(() => navigate("/trips/b"));
    const one = render(<Page />);
    scrollTo(one.getByTestId("page"), 500);
    one.unmount();
    act(() => navigate("/trips/b"));
    const two = render(<Page />);
    expect(two.getByTestId("page").scrollTop).toBe(0);
  });
});
