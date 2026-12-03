// The FigCraft release this JAgentDesk version installs (spec 48.1, ADR-0086 §1). Updating
// FigCraft means changing the version and every hash below in a new JAgentDesk release; the
// hashes come from the release's SHA256SUMS.txt
// (https://github.com/storytold/figcraft/releases/tag/v0.19.0). FigCraft is MIT OR Apache-2.0.

export const FIGCRAFT_VERSION = "0.19.0";
export const FIGCRAFT_RELEASE_BASE_URL = `https://github.com/storytold/figcraft/releases/download/v${FIGCRAFT_VERSION}`;
/** Tests point downloads at a local server; the hashes still have to match. */
export const FIGCRAFT_RELEASE_URL_ENV = "JAGENTDESK_FIGCRAFT_RELEASE_URL";

export interface FigcraftAsset {
  file: string;
  sha256: string;
  /** Path of the CLI inside the extracted archive (CLI assets only). */
  binary?: string;
}

/** `figcraft-cli` per `${process.platform}-${process.arch}`. */
export const FIGCRAFT_CLI_ASSETS: Readonly<Record<string, FigcraftAsset>> = {
  "darwin-arm64": {
    file: "figcraft-cli-0.19.0-macos-universal.zip",
    sha256: "435a282994cbcdb35d6dfbf9d52e303fce7b3ab47ed21b8759723704d1a546e7",
    binary: "figcraft-cli-0.19.0-macos-universal/figcraft-cli",
  },
  "darwin-x64": {
    file: "figcraft-cli-0.19.0-macos-universal.zip",
    sha256: "435a282994cbcdb35d6dfbf9d52e303fce7b3ab47ed21b8759723704d1a546e7",
    binary: "figcraft-cli-0.19.0-macos-universal/figcraft-cli",
  },
  // Linux and Windows ship the CLI inside the app archives (no separate CLI asset).
  "linux-x64": {
    file: "figcraft-0.19.0-linux-x86_64.tar.gz",
    sha256: "fd640e7b3af81a5a8661c808f353ce4f0902d2e05af111f61af9e8d603433b60",
    binary: "figcraft-0.19.0-linux-x86_64/figcraft-cli",
  },
  "linux-arm64": {
    file: "figcraft-0.19.0-linux-aarch64.tar.gz",
    sha256: "72bc333c62bfd53997e82a4e6ce01bbc309549b24c3da2345f48e6960eaac2e8",
    binary: "figcraft-0.19.0-linux-aarch64/figcraft-cli",
  },
  "win32-x64": {
    file: "figcraft-0.19.0-windows-x64-portable.zip",
    sha256: "d7139c1cd72fc07aa48e703a0916ed89ec6df1a276e15ea034fcb45372e32e6c",
    binary: "figcraft-0.19.0-windows-x64-portable/figcraft-cli.exe",
  },
  "win32-arm64": {
    file: "figcraft-0.19.0-windows-arm64-portable.zip",
    sha256: "73cbe2c07ec7eab8edfb77792e851184d051e3a4f86c15d2e543ad4050076271",
    binary: "figcraft-0.19.0-windows-arm64-portable/figcraft-cli.exe",
  },
};

export const FIGCRAFT_WEB_ASSET: FigcraftAsset = {
  file: "figcraft-web-0.19.0.zip",
  sha256: "db0ac66af79f44a65d6f797d9687b82f0318f1d8d0e82f0ed6902d4874658302",
};
/** Top folder of the web archive. */
export const FIGCRAFT_WEB_ROOT = "figcraft-web-0.19.0";

export function figcraftPlatformKey(
  platform: string = process.platform,
  arch: string = process.arch,
) {
  return `${platform}-${arch}`;
}
