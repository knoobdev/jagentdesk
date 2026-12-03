// Web: each locale other than English is its own chunk, loaded when selected (spec 47.1). In
// the startup bundle they were 1.6 MiB of source the renderer kept for every user, escaped to
// ASCII. The language provider holds its first render until the selected locale has loaded, and a
// later switch keeps the current language until the new one is ready.

type LocaleResource = Record<string, unknown>;

const loaders: Record<string, () => Promise<LocaleResource>> = {
  ar: () => import("./resources/ar").then((module) => module.ar),
  es: () => import("./resources/es").then((module) => module.es),
  fr: () => import("./resources/fr").then((module) => module.fr),
  ja: () => import("./resources/ja").then((module) => module.ja),
  vi: () => import("./resources/vi").then((module) => module.vi),
  "pt-BR": () => import("./resources/pt-BR").then((module) => module.ptBR),
  ru: () => import("./resources/ru").then((module) => module.ru),
  "zh-CN": () => import("./resources/zh-CN").then((module) => module.zhCN),
};

export function readLocaleResource(
  language: string,
  done: (resource: LocaleResource | undefined) => void,
  fail: (error: unknown) => void,
): void {
  const load = loaders[language];
  if (!load) {
    done(undefined);
    return;
  }
  void (async () => {
    let resource: LocaleResource;
    try {
      resource = await load();
    } catch (error) {
      fail(error);
      return;
    }
    done(resource);
  })();
}
