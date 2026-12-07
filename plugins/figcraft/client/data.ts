import { useCallback, useEffect, useState } from "react";
import { create } from "zustand";
import type {
  FigcraftFigmaAccount,
  FigcraftFile,
  FigcraftStatus,
} from "@jagentdesk/protocol/figcraft/rpc-schemas";
import { useHostRuntimeClient } from "../../../packages/app/src/plugins/builtin/host-api";

// FigCraft screen state (spec 48.2). What the screen comes back to after it unmounts (selection,
// editor open) lives in a module store; lists come from one request plus the daemon's pushes.

export interface FigcraftView {
  selectedPath: string | null;
  /** `grid` (page previews) or `editor` (the embedded FigCraft web build). */
  mode: "grid" | "editor";
  query: string;
  /** Bumped to make lists reload (a create, import, Figma open). */
  generation: number;
  /** The page the editor opens on (a page tile was clicked); null: the file's own page. */
  openPage: string | null;
  /** The part of `openPage`, for a Figma page kept in parts (spec 48.2a); null: its first. */
  openPart: number | null;
  /** Pages a Figma open could not load (spec 48.2c), shown above that file's previews. */
  pageErrors: { path: string; lines: string[] } | null;
}

interface FigcraftViewState {
  views: Record<string, FigcraftView>;
  update(serverId: string, patch: Partial<FigcraftView>): void;
  bump(serverId: string): void;
}

const EMPTY_VIEW: FigcraftView = {
  selectedPath: null,
  mode: "grid",
  query: "",
  generation: 0,
  openPage: null,
  openPart: null,
  pageErrors: null,
};

export const useFigcraftViewStore = create<FigcraftViewState>((set) => ({
  views: {},
  update: (serverId, patch) =>
    set((state) => ({
      views: { ...state.views, [serverId]: { ...(state.views[serverId] ?? EMPTY_VIEW), ...patch } },
    })),
  bump: (serverId) =>
    set((state) => {
      const view = state.views[serverId] ?? EMPTY_VIEW;
      return {
        views: { ...state.views, [serverId]: { ...view, generation: view.generation + 1 } },
      };
    }),
}));

export function useFigcraftView(serverId: string): FigcraftView {
  return useFigcraftViewStore((state) => state.views[serverId] ?? EMPTY_VIEW);
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Install state: one request, then `figcraft.status.changed` pushes. */
export function useFigcraftStatus(serverId: string): {
  status: FigcraftStatus | null;
  error: string | null;
  retry: () => void;
} {
  const client = useHostRuntimeClient(serverId);
  const [status, setStatus] = useState<FigcraftStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!client) return undefined;
    let cancelled = false;
    const off = client.on("figcraft.status.changed", (message) => {
      if (!cancelled) setStatus(message.payload.status);
    });
    client
      .figcraft("figcraft.get_status.request", {})
      .then((payload) => {
        if (!cancelled) {
          setStatus(payload.status);
          setError(payload.error);
        }
        return payload;
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(errorText(caught));
      });
    return () => {
      cancelled = true;
      off();
    };
  }, [client]);
  const retry = useCallback(() => {
    if (!client) return;
    void client
      .figcraft("figcraft.install.retry.request", {}, { timeout: 30 * 60_000 })
      .then((payload) => {
        setStatus(payload.status);
        return payload;
      })
      .catch((caught: unknown) => setError(errorText(caught)));
  }, [client]);
  return { status, error, retry };
}

/** Design files on the host (workspaces, Designs, Figma working copies). */
export function useFigcraftFiles(
  serverId: string,
  enabled: boolean,
): { files: FigcraftFile[]; loading: boolean; error: string | null } {
  const client = useHostRuntimeClient(serverId);
  const { query, generation } = useFigcraftView(serverId);
  const [files, setFiles] = useState<FigcraftFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!client || !enabled) return undefined;
    let cancelled = false;
    setLoading(true);
    client
      .figcraft("figcraft.files.list.request", { query })
      .then((payload) => {
        if (!cancelled) {
          setFiles(payload.files);
          setError(payload.error);
        }
        return payload;
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(errorText(caught));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [client, enabled, generation, query]);
  return { files, loading, error };
}

/** Figma accounts: one request, then `figcraft.figma.accounts.changed` pushes. */
export function useFigmaAccounts(serverId: string): {
  accounts: FigcraftFigmaAccount[];
  loading: boolean;
} {
  const client = useHostRuntimeClient(serverId);
  const [accounts, setAccounts] = useState<FigcraftFigmaAccount[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!client) return undefined;
    let cancelled = false;
    const off = client.on("figcraft.figma.accounts.changed", (message) => {
      if (!cancelled) setAccounts(message.payload.accounts);
    });
    client
      .figcraft("figcraft.figma.accounts.list.request", {})
      .then((payload) => {
        if (!cancelled) setAccounts(payload.accounts);
        return payload;
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      off();
    };
  }, [client]);
  return { accounts, loading };
}

/** Decodes base64 to bytes without Node's Buffer (React Native and the browser). */
export function base64ToBytes(base64: string): Uint8Array {
  const binary = globalThis.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk)
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  return globalThis.btoa(binary);
}

/** `Local` or `Figma · {{teamName}}` (spec 48.2). */
export function fileBadge(file: FigcraftFile): { kind: "local" | "figma"; team: string | null } {
  return file.source === "figma"
    ? { kind: "figma", team: file.groupLabel }
    : { kind: "local", team: null };
}

export function groupFiles(
  files: FigcraftFile[],
): { key: string; label: string; files: FigcraftFile[] }[] {
  const groups = new Map<string, { key: string; label: string; files: FigcraftFile[] }>();
  for (const file of files) {
    const key = `${file.source}:${file.groupId ?? ""}`;
    let group = groups.get(key);
    if (!group) {
      group = { key, label: file.groupLabel, files: [] };
      groups.set(key, group);
    }
    group.files.push(file);
  }
  const rank = (key: string) => {
    if (key.startsWith("workspace")) return 0;
    return key.startsWith("designs") ? 1 : 2;
  };
  return [...groups.values()].sort(
    (a, b) => rank(a.key) - rank(b.key) || a.label.localeCompare(b.label),
  );
}
