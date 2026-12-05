// The editor theme JSON (figcraftSetTheme) of every JAgentDesk theme, from the app's own theme.ts
// and plugins/figcraft/client/editor-theme.ts (fcwasm, ADR-0088 §3). react-native is stubbed: the
// themes only read Platform.select for font stacks.
// usage: node theme-tokens.mjs > themes.json
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const entry = `
import * as t from "./packages/app/src/styles/theme";
import { figcraftHostTheme } from "./plugins/figcraft/client/editor-theme";
const themes = {
  light: t.lightTheme, dark: t.darkTheme, zinc: t.darkZincTheme, midnight: t.darkMidnightTheme,
  claude: t.darkClaudeTheme, ghostty: t.darkGhosttyTheme, pureBlack: t.darkPureBlackTheme,
  gumloop: t.gumloopLightTheme, gumloopDark: t.gumloopDarkTheme,
};
const out = {};
for (const [name, theme] of Object.entries(themes)) out[name] = figcraftHostTheme(theme.colors, theme.colorScheme);
console.log(JSON.stringify(out));
`;
const result = await build({
  stdin: { contents: entry, resolveDir: REPO, loader: "ts" },
  bundle: true,
  write: false,
  platform: "node",
  format: "esm",
  logLevel: "error",
  plugins: [
    {
      name: "stub-react-native",
      setup(b) {
        b.onResolve({ filter: /^react-native$/ }, () => ({ path: "rn", namespace: "stub" }));
        b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
          contents: "export const Platform = { OS: 'web', select: (o) => o.web ?? o.default };",
          loader: "js",
        }));
      },
    },
  ],
});
await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`
);
