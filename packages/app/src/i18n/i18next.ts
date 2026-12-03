import { createInstance, type BackendModule } from "i18next";
import { initReactI18next } from "react-i18next";
import { observeI18nInit } from "./init";
import { readLocaleResource } from "./locale-resources";
import { en } from "./resources/en";

// English is bundled and registered up front; other locales come from readLocaleResource
// (synchronous on native, a chunk per locale on web).
const bundledTranslations: BackendModule = {
  type: "backend",
  init() {},
  read(language, _namespace, callback) {
    if (language === "en") {
      callback(null, en);
      return;
    }
    readLocaleResource(
      language,
      (resource) => callback(null, resource),
      (error) => callback(error instanceof Error ? error : new Error(String(error)), false),
    );
  },
};

const i18n = createInstance();

observeI18nInit(
  i18n
    .use(bundledTranslations)
    .use(initReactI18next)
    .init({
      compatibilityJSON: "v4",
      fallbackLng: "en",
      lng: "en",
      partialBundledLanguages: true,
      resources: {
        en: { translation: en },
      },
      interpolation: {
        escapeValue: false,
      },
      react: {
        useSuspense: false,
      },
    }),
);

export { i18n };
