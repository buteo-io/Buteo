import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import LanguageDetector from "i18next-browser-languagedetector";
import en from "./locales/en.json";
import de from "./locales/de.json";
import type { Language } from "./api";

/** The UI languages, each named in itself. */
export const LANGUAGES: [Language, string][] = [
  ["en", "English"],
  ["de", "Deutsch"],
];

// Screen readers and hyphenation read the page language from <html lang>.
// resolvedLanguage, not the requested one: a French browser still gets English text.
i18n.on("languageChanged", (lng) => {
  document.documentElement.lang = i18n.resolvedLanguage ?? lng;
});

const options = {
  resources: { en: { translation: en }, de: { translation: de } },
  fallbackLng: "en",
  interpolation: { escapeValue: false },
};

// Same detection and storage key as the old UI, so saved choices carry over.
i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    ...options,
    detection: {
      order: ["localStorage", "navigator"],
      caches: ["localStorage"],
    },
  });

/** A separate instance fixed to `lng`: no detection, nothing saved, `i18n` untouched. */
export function fixedI18n(lng: string) {
  const inst = i18n.createInstance();
  void inst.init({ ...options, lng });
  return inst;
}

export default i18n;
