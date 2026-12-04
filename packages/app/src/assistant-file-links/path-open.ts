import { resolveMissingNestedRelativeFile, type GetDirectorySuggestions } from "./resolver";
import { normalizeInlinePathTarget, type InlinePathTarget } from "./parse";
import {
  normalizeWorkspaceFileLocation,
  type WorkspaceFileLocation,
  type OpenFileDisposition,
} from "@/workspace/file-open";
import { resolveFilePreviewReadTarget } from "@/file-explorer/preview-target";
import { isAbsolutePath } from "@/utils/path";

interface PathOpenInput {
  file?: string;
  directory: string;
  lineStart?: number;
  workspaceRoot: string;
  client: { listDirectory(root: string, path: string): Promise<unknown> } | null;
}

type PathOpenTarget =
  | { kind: "file" }
  | { kind: "directory"; directoryPath: string }
  | { kind: "outsideDirectory"; directoryPath: string };

// Workspace paths arrive relative to the root; anything still absolute or
// home-relative lives outside it, where the Files panel cannot list it.
function isOutsideWorkspacePath(pathValue: string): boolean {
  return isAbsolutePath(pathValue) || pathValue === "~" || pathValue.startsWith("~/");
}

/** Resolve folders from filesystem facts, including names that contain dots. */
export async function resolveInlinePathOpen(input: PathOpenInput): Promise<PathOpenTarget> {
  if (!input.file) {
    return isOutsideWorkspacePath(input.directory)
      ? { kind: "outsideDirectory", directoryPath: input.directory }
      : { kind: "directory", directoryPath: input.directory };
  }
  if (input.lineStart !== undefined || !input.workspaceRoot.trim() || !input.client) {
    return { kind: "file" };
  }
  const outside = isOutsideWorkspacePath(input.file);
  const probe = outside
    ? resolveFilePreviewReadTarget({ path: input.file, workspaceRoot: input.workspaceRoot })
    : { cwd: input.workspaceRoot, path: input.file };
  if (!probe) return { kind: "file" };
  try {
    await input.client.listDirectory(probe.cwd, probe.path);
  } catch {
    return { kind: "file" };
  }
  return {
    kind: outside ? "outsideDirectory" : "directory",
    directoryPath: input.file,
  };
}

export function createInlinePathOpener(input: {
  workspaceRoot: string;
  client:
    | (NonNullable<PathOpenInput["client"]> & { getDirectorySuggestions?: GetDirectorySuggestions })
    | null;
  openFile: (location: WorkspaceFileLocation, disposition: OpenFileDisposition) => void;
  openDirectory: (path: string) => void;
  openOutsideDirectory: (path: string) => void;
}) {
  let generation = 0;
  return {
    async open(target: InlinePathTarget, disposition: OpenFileDisposition) {
      const ownGeneration = ++generation;
      if (input.client?.getDirectorySuggestions) {
        target = await resolveMissingNestedRelativeFile({
          target,
          workspaceRoot: input.workspaceRoot,
          getDirectorySuggestions: input.client.getDirectorySuggestions.bind(input.client),
        });
        if (ownGeneration !== generation) return;
      }
      const normalized = normalizeInlinePathTarget(target.path, input.workspaceRoot);
      if (!normalized) return;
      const destination = await resolveInlinePathOpen({
        ...normalized,
        lineStart: target.lineStart,
        workspaceRoot: input.workspaceRoot,
        client: input.client,
      });
      if (ownGeneration !== generation) return;
      if (destination.kind === "directory") {
        input.openDirectory(destination.directoryPath);
      } else if (destination.kind === "outsideDirectory") {
        input.openOutsideDirectory(destination.directoryPath);
      } else if (normalized.file) {
        const location = normalizeWorkspaceFileLocation({
          path: normalized.file,
          lineStart: target.lineStart,
          lineEnd: target.lineEnd,
        });
        if (location) input.openFile(location, disposition);
      }
    },
    cancel() {
      generation += 1;
    },
  };
}
