// Native: literal requires keep every locale in the app for offline use while evaluating a
// resource module only when selected. Synchronous reads preserve the language provider's
// contract: translations are ready before it renders children. Web: locale-resources.web.ts.

type LocaleResource = Record<string, unknown>;

export function readLocaleResource(
  language: string,
  done: (resource: LocaleResource | undefined) => void,
  _fail: (error: unknown) => void,
): void {
  switch (language) {
    case "ar":
      done(require("./resources/ar").ar);
      return;
    case "es":
      done(require("./resources/es").es);
      return;
    case "fr":
      done(require("./resources/fr").fr);
      return;
    case "ja":
      done(require("./resources/ja").ja);
      return;
    case "vi":
      done(require("./resources/vi").vi);
      return;
    case "pt-BR":
      done(require("./resources/pt-BR").ptBR);
      return;
    case "ru":
      done(require("./resources/ru").ru);
      return;
    case "zh-CN":
      done(require("./resources/zh-CN").zhCN);
      return;
    default:
      done(undefined);
  }
}
