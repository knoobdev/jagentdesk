import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildXmlPlist } from "./plist.js";
import { nestedCode } from "./signer.js";

let root = "";

async function bundle(relative: string, executable: string | null): Promise<void> {
  const dir = path.join(root, relative);
  await mkdir(dir, { recursive: true });
  if (executable === null) return;
  await writeFile(
    path.join(dir, "Info.plist"),
    buildXmlPlist({ CFBundleIdentifier: "dev.test", CFBundleExecutable: executable }),
  );
  await writeFile(path.join(dir, executable), "binary");
}

async function file(relative: string): Promise<void> {
  await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
  await writeFile(path.join(root, relative), "binary");
}

async function walk(): Promise<string[]> {
  const app = path.join(root, "Payload", "Runner.app");
  return (await nestedCode(app)).map(
    (entry) => `${entry.kind} ${path.relative(app, entry.path).split(path.sep).join("/")}`,
  );
}

describe("nestedCode", () => {
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "jad-nested-code-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("lists the WebDriverAgent test bundle and its framework inside out", async () => {
    await bundle("Payload/Runner.app", "Runner");
    await bundle("Payload/Runner.app/PlugIns/WebDriverAgentRunner.xctest", "WebDriverAgentRunner");
    await bundle(
      "Payload/Runner.app/PlugIns/WebDriverAgentRunner.xctest/Frameworks/WebDriverAgentLib.framework",
      "WebDriverAgentLib",
    );
    expect(await walk()).toEqual([
      "library PlugIns/WebDriverAgentRunner.xctest/Frameworks/WebDriverAgentLib.framework",
      "bundle PlugIns/WebDriverAgentRunner.xctest",
    ]);
  });

  it("signs an extension's own frameworks before the extension, app libraries first", async () => {
    await bundle("Payload/Runner.app", "Runner");
    await bundle("Payload/Runner.app/Frameworks/Shared.framework", "Shared");
    await file("Payload/Runner.app/Frameworks/libhello.dylib");
    await bundle("Payload/Runner.app/PlugIns/Share.appex", "Share");
    await bundle(
      "Payload/Runner.app/PlugIns/Share.appex/Frameworks/ShareKit.framework",
      "ShareKit",
    );
    await file("Payload/Runner.app/PlugIns/Share.appex/Frameworks/libshare.dylib");
    await bundle("Payload/Runner.app/Extensions/Widget.appex", "Widget");
    expect(await walk()).toEqual([
      "library Frameworks/Shared.framework",
      "library Frameworks/libhello.dylib",
      "library PlugIns/Share.appex/Frameworks/ShareKit.framework",
      "library PlugIns/Share.appex/Frameworks/libshare.dylib",
      "appex PlugIns/Share.appex",
      "appex Extensions/Widget.appex",
    ]);
  });

  it("skips folders under PlugIns that hold no executable and files that are not code", async () => {
    await bundle("Payload/Runner.app", "Runner");
    await bundle("Payload/Runner.app/PlugIns/Resources.bundle", null);
    await file("Payload/Runner.app/PlugIns/notes.txt");
    await file("Payload/Runner.app/Frameworks/readme.txt");
    expect(await walk()).toEqual([]);
  });

  it("lists nothing for an app without nested code", async () => {
    await bundle("Payload/Runner.app", "Runner");
    expect(await walk()).toEqual([]);
  });
});
