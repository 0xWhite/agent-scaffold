export {
  BRAND_NAME,
  LOCALE_COOKIE,
  LOCALE_HEADER,
  LOCALE_HTML_LANG,
  LOCALE_LABELS,
  SUPPORTED_LOCALES,
  detectAcceptLanguage,
  isLocale,
  localePath,
  normalizeLocale,
  resolveDefaultLocale,
  swapLocaleInPath,
  type Locale,
} from "./config";

export {
  dictionaries,
  en,
  translate,
  zh,
  type WebMessageKey,
} from "./locales/web";

export {
  landingContent,
  type CapabilityItem,
  type LandingBundle,
  type QuickPromptItem,
  type ShowcaseCaseContent,
  type WorkflowStepItem,
} from "./locales/landing";
