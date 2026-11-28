import path from "node:path";

// Path overrides read at module load. Electron's `app.setPath` throws on a relative path, and an
// exception at module load shows a modal error dialog and then runs on the default userData —
// the user's real profile. Resolve overrides against the launch directory instead, and stop the
// app when a value cannot be used.

export type PathOverride =
  | { kind: "none" }
  | { kind: "ok"; dir: string }
  | { kind: "invalid"; message: string };

export function resolvePathOverride(
  name: string,
  raw: string | undefined,
  cwd: string = process.cwd(),
): PathOverride {
  const value = raw?.trim();
  if (!value) return { kind: "none" };
  if (value.includes("\0")) return { kind: "invalid", message: `${name} contains a NUL byte` };
  try {
    return { kind: "ok", dir: path.resolve(cwd, value) };
  } catch (error) {
    return {
      kind: "invalid",
      message: `${name} cannot be resolved: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}
