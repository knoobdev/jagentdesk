// COMPAT(figcraft-engine-types): added in v0.12.13, remove once the Figma import rewrite
// (plugins/figcraft/server/figma/*) imports from ./engine.js. `figcraft-cli` is gone (ADR-0088
// §2): these names are the in-process engine's, kept here so that rewrite merges unchanged.
export {
  FigcraftEngine as FigcraftCli,
  FigcraftEngineError as FigcraftCliError,
  type FigcraftDocumentJson,
  type FigcraftDocumentNode,
  type FigcraftInfo,
  type FigcraftInfoPage,
} from "./engine.js";
