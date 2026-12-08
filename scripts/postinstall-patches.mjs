import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, relative } from "node:path";

// In CI we often install a single workspace (e.g. server/website). Only apply patches
// when the patched dependency is actually present.
// `cwd` is where patch-package must run from. Packages that npm does not hoist to the
// workspace root live in their workspace's own node_modules, and patch-package resolves
// the patch's node_modules/... paths relative to its working directory.
const patchedPackages = [
  // Wait 1000 ms (react-navigation#13217) instead of 100 ms for browser popstate after
  // history.go(n), and track the target entry id + replacement path so a late popstate settles
  // in place instead of triggering the user-Back resetRoot listener (#9189, expo/expo#50374).
  // Remove when the installed expo-router includes this fix.
  {
    nodeModulesPath: "node_modules/expo-router",
    patchPrefix: "expo-router+",
  },
  { nodeModulesPath: "node_modules/mermaid", patchPrefix: "mermaid+" },
  // Portal state lives in a store that each host subscribes to. As the provider's context value it
  // changed on every portal add, update and remove, and React searched every fiber under the
  // provider (the whole app) for consumers. No upstream fix; keep while the app uses this package.
  // Keyed hosts: backport of https://github.com/gorhom/react-native-portal/pull/62, unreleased
  // after 1.0.14. Remove the PortalHost hunks when an installed release includes it.
  {
    nodeModulesPath: "node_modules/@gorhom/portal",
    patchPrefix: "@gorhom+portal+",
  },
  // Backport of React 19.3.0 to the development builds: clear each render timing after reporting
  // it. The browser keeps every performance measure for the life of the page, so a development
  // session held millions of them and gigabytes of memory. Remove when react-dom is >= 19.3.0.
  {
    nodeModulesPath: "node_modules/react-dom",
    patchPrefix: "react-dom+",
  },
  // The web hunks take a fresh exit snapshot before moving children into the clone, so a
  // fading toast stays where it was (Paseo #12296).
  {
    nodeModulesPath: "node_modules/react-native-reanimated",
    patchPrefix: "react-native-reanimated+",
  },
  { nodeModulesPath: "node_modules/@legendapp/list", patchPrefix: "@legendapp+list+" },
  { nodeModulesPath: "node_modules/expo-modules-core", patchPrefix: "expo-modules-core+" },
  // Exports BottomSheetModalInternalProvider so a subtree can host its own sheets on the shared
  // modal stack (see packages/app/src/components/ui/isolated-bottom-sheet-modal/index.tsx), and
  // keeps a dismissing modal's status through its final onChange(-1), so a modal with
  // enableDismissOnClose=false that unmounts while presented still leaves the portal, and removes
  // the portal of a modal that unmounts before its opening animation starts.
  // Dimensions subscription cleanup: https://github.com/gorhom/react-native-bottom-sheet/issues/2734
  // and https://github.com/gorhom/react-native-bottom-sheet/pull/2751. Remove the useAnimatedLayout
  // hunks once an installed release includes the cleanup; retain the other local hunks.
  {
    nodeModulesPath: "node_modules/@gorhom/bottom-sheet",
    patchPrefix: "@gorhom+bottom-sheet+",
  },
  // Adaptive themes: also keep setAdaptiveThemes(true) from leaving a `:root.<theme>` class that
  // outranks the OS color scheme rules (#12536, jpudysz/react-native-unistyles#1411).
  {
    nodeModulesPath: "node_modules/react-native-unistyles",
    patchPrefix: "react-native-unistyles+",
  },
  {
    nodeModulesPath: "packages/app/node_modules/react-native-svg",
    patchPrefix: "react-native-svg+",
    cwd: "packages/app",
  },
  { nodeModulesPath: "node_modules/react-native-svg", patchPrefix: "react-native-svg+" },
  {
    nodeModulesPath: "node_modules/react-native-markdown-display",
    patchPrefix: "react-native-markdown-display+",
  },
  {
    nodeModulesPath: "node_modules/react-native",
    patchPrefix: "react-native+",
  },
  // Every classic schema carried ~40 own closures (parse family, string formats, unwrap,
  // ~standard, toJSONSchema, description) and its own traits Set: 4-7 KB per schema (now ~0.5 KB
  // for a string or number). The protocol builds tens of
  // thousands, so they were half of the renderer's JS heap (103 -> 57 MB at idle) and a large
  // part of the daemon's. The patch moves them to prototype getters that bind on first use, as
  // zod 4.4 already does for the builder methods. Upstream keeps the parse family eager on
  // purpose; keep the patch while the protocol's schemas are classic zod.
  // `util.defineLazy` (24k calls in the renderer) and `util.cached` share one accessor pair per
  // key or a class getter instead of closures per call, and drop the getter once it ran: the wire
  // schemas' Node heap 46.7 -> 33.8 MB.
  { nodeModulesPath: "node_modules/zod", patchPrefix: "zod+" },
  {
    nodeModulesPath: "node_modules/react-native-draggable-flatlist",
    patchPrefix: "react-native-draggable-flatlist+",
  },
  // Android mouse buttons: backport of
  // https://github.com/software-mansion/react-native-gesture-handler/pull/4265 (2.33.0), so a
  // mouse click reaches Tap and LongPress. Remove the RNGestureHandlerRootView, Extensions and
  // LongPressGestureHandler hunks at >= 2.33.0.
  {
    nodeModulesPath: "node_modules/react-native-gesture-handler",
    patchPrefix: "react-native-gesture-handler+",
  },
  {
    nodeModulesPath: "packages/server/node_modules/@opencode-ai/sdk",
    patchPrefix: "@opencode-ai+sdk+",
    cwd: "packages/server",
  },
  // Windows: wait 30 s instead of 5 s for the ConPTY output worker to report ready. A loaded
  // machine delays that message past 5 s, and the program then exits with code -1 before it
  // starts. Upstream keeps 5 s through 1.2.0-beta.18; keep while the server uses node-pty.
  {
    nodeModulesPath: "packages/server/node_modules/node-pty",
    patchPrefix: "node-pty+",
    cwd: "packages/server",
  },
];

const installedPackages = patchedPackages.flatMap((entry) => {
  if (existsSync(entry.nodeModulesPath)) return [entry];
  const appPath = join("packages/app", entry.nodeModulesPath);
  if (!entry.cwd && existsSync(appPath)) {
    return [{ ...entry, nodeModulesPath: appPath, cwd: "packages/app" }];
  }
  return [];
});

if (!existsSync("patches") || installedPackages.length === 0) {
  process.exit(0);
}

const patchFiles = readdirSync("patches").filter((file) => file.endsWith(".patch"));

// Group patch files by the directory patch-package must run from.
const patchFilesByCwd = new Map();
for (const { patchPrefix, cwd = "." } of installedPackages) {
  const files = patchFiles.filter((file) => file.startsWith(patchPrefix));
  if (files.length === 0) {
    continue;
  }
  const group = patchFilesByCwd.get(cwd) ?? [];
  group.push(...files);
  patchFilesByCwd.set(cwd, group);
}

if (patchFilesByCwd.size === 0) {
  process.exit(0);
}

const isWindows = process.platform === "win32";
const cmd = isWindows ? "patch-package.cmd" : "patch-package";

let groupIndex = 0;
for (const [cwd, files] of patchFilesByCwd) {
  groupIndex += 1;
  const tempPatchDir = join(".tmp", `postinstall-patches-${process.pid}-${groupIndex}`);

  mkdirSync(tempPatchDir, { recursive: true });
  for (const patchFile of files) {
    copyFileSync(join("patches", patchFile), join(tempPatchDir, patchFile));
  }

  let result;
  try {
    result = spawnSync(cmd, ["--patch-dir", relative(cwd, tempPatchDir), "--error-on-fail"], {
      cwd,
      shell: isWindows,
      stdio: "inherit",
      windowsHide: true,
    });
  } finally {
    rmSync(tempPatchDir, { recursive: true, force: true });
  }

  if (result.error) {
    console.error("postinstall-patches: patch-package failed to spawn:", result.error.message);
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

process.exit(0);
