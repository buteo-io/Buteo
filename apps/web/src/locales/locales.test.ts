import { describe, expect, it } from "vitest";
import en from "./en.json";
import de from "./de.json";

function keys(o: object, p = ""): string[] {
  return Object.entries(o)
    .flatMap(([k, v]) =>
      v && typeof v === "object" ? keys(v, `${p}${k}.`) : [`${p}${k}`],
    )
    .sort();
}

describe("locales", () => {
  it("EN and DE have the same keys", () => {
    expect(keys(de)).toEqual(keys(en));
  });
});
