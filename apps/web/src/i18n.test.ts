import { describe, expect, it } from "vitest";
import i18n from "./i18n";

describe("i18n", () => {
  it("keeps <html lang> in sync with the UI language", async () => {
    await i18n.changeLanguage("de");
    expect(document.documentElement.lang).toBe("de");
    await i18n.changeLanguage("en");
    expect(document.documentElement.lang).toBe("en");
  });

  it("declares the fallback when the browser language is unsupported", async () => {
    await i18n.changeLanguage("fr-FR");
    expect(document.documentElement.lang).toBe("en");
    await i18n.changeLanguage("en");
  });
});
