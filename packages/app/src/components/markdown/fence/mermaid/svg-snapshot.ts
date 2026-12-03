import { useCallback, useState } from "react";
import type { DiagramColorScheme } from "./render-model";
import type { MarkdownPhase } from "./types";

// Rendered diagrams by source and theme, so a diagram that scrolls back into view (or a chat that
// remounts) shows its image without starting a sandboxed frame again (spec 47.1).
export interface MermaidSvgSnapshot {
  source: string;
  colorScheme: DiagramColorScheme;
  svg: string;
}

const SNAPSHOT_LIMIT = 30;
const snapshots = new Map<string, MermaidSvgSnapshot>();

function key(source: string, colorScheme: DiagramColorScheme): string {
  return `${colorScheme}\u0000${source}`;
}

export function readCachedMermaidSvg(
  source: string,
  colorScheme: DiagramColorScheme,
): MermaidSvgSnapshot | null {
  return snapshots.get(key(source, colorScheme)) ?? null;
}

export function cacheMermaidSvg(snapshot: MermaidSvgSnapshot): void {
  const entry = key(snapshot.source, snapshot.colorScheme);
  snapshots.delete(entry);
  if (snapshots.size >= SNAPSHOT_LIMIT) {
    const oldest = snapshots.keys().next().value;
    if (oldest !== undefined) snapshots.delete(oldest);
  }
  snapshots.set(entry, snapshot);
}

/**
 * An `<img>` never runs script or loads anything an SVG references, so the diagram keeps the
 * sandbox's guarantees after it leaves the frame.
 */
export function mermaidSvgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * The diagram's SVG once it is final: the message is complete and the image is of the source and
 * theme on screen. `rememberSvg` takes each render the frame reports.
 */
export function useFinalMermaidSvg(input: {
  source: string;
  colorScheme: DiagramColorScheme;
  phase: MarkdownPhase;
  visibleSource: string | null;
}) {
  const { source, colorScheme, phase, visibleSource } = input;
  const [snapshot, setSnapshot] = useState(() => readCachedMermaidSvg(source, colorScheme));
  const rememberSvg = useCallback(
    (message: { source: string; colorScheme: DiagramColorScheme; svg?: string }) => {
      if (message.svg === undefined) return;
      const next = { source: message.source, colorScheme: message.colorScheme, svg: message.svg };
      cacheMermaidSvg(next);
      setSnapshot(next);
    },
    [],
  );
  const isFinal =
    phase === "complete" &&
    snapshot !== null &&
    snapshot.source === source &&
    snapshot.colorScheme === colorScheme &&
    visibleSource === source;
  return { finalSnapshot: isFinal ? snapshot : null, rememberSvg };
}
