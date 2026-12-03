import * as Localization from "expo-localization";
import { type ReactNode, useMemo, useState, useSyncExternalStore } from "react";
import { I18nextProvider } from "react-i18next";
import { isWeb } from "@/constants/platform";
import { useAppSettings } from "@/hooks/use-settings";
import { i18n } from "./i18next";
import { resolveSupportedLocale, type SupportedLocale } from "./locales";
import { ensureI18nLanguageForRender, reportI18nError } from "./sync-language";

interface I18nProviderProps {
  children: ReactNode;
}

function getSystemLocales(): string[] {
  if (isWeb && typeof navigator !== "undefined" && navigator.languages.length > 0) {
    return [...navigator.languages];
  }

  return Localization.getLocales().map((locale) => locale.languageTag);
}

function subscribeLanguage(listener: () => void): () => void {
  i18n.on("languageChanged", listener);
  return () => i18n.off("languageChanged", listener);
}

function readLanguage(): string | undefined {
  return i18n.language;
}

// Web loads a locale other than English as a chunk (locale-resources.web.ts). The app's first
// render waits for it so it never shows English first; after that, a switch keeps the current
// language on screen until the new one is ready. Native reads synchronously and never waits.
let childrenShown = false;

export function I18nProvider({ children }: I18nProviderProps) {
  const { settings } = useAppSettings();
  const systemLocales = useMemo(() => getSystemLocales(), []);
  const locale = resolveSupportedLocale(settings.language, systemLocales);
  const language = useSyncExternalStore(subscribeLanguage, readLanguage, readLanguage);
  const [failedLocale, setFailedLocale] = useState<SupportedLocale | null>(null);

  ensureI18nLanguageForRender(locale, i18n, (message, error) => {
    reportI18nError(message, error);
    setFailedLocale(locale);
  });

  if (!childrenShown && language !== locale && failedLocale !== locale) return null;
  childrenShown = true;
  return <I18nextProvider i18n={i18n}>{children}</I18nextProvider>;
}
