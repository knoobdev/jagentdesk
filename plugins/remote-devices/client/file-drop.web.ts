import { useEffect, useRef, useState, type RefObject } from "react";
import type { View } from "react-native";
import type { DroppedFile } from "./file-drop";

export type { DroppedFile } from "./file-drop";

function hasFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes("Files");
}

/**
 * Accepts files dropped on the element (a React Native View is its DOM element on web). The
 * events stop here so the app-wide composer drop zone does not take them. Returns whether a drag
 * is over the element.
 */
export function useFileDropTarget(
  ref: RefObject<View | null>,
  enabled: boolean,
  onDrop: (files: DroppedFile[]) => void,
): boolean {
  const [over, setOver] = useState(false);
  const latest = useRef(onDrop);
  latest.current = onDrop;
  useEffect(() => {
    const element = ref.current as unknown as HTMLElement | null;
    if (!element || !enabled) return undefined;
    let depth = 0;
    const enter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      depth += 1;
      setOver(true);
    };
    const overHandler = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    };
    const leave = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.stopPropagation();
      depth = Math.max(0, depth - 1);
      if (depth === 0) setOver(false);
    };
    const drop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      depth = 0;
      setOver(false);
      const files = Array.from(event.dataTransfer?.files ?? []).map(
        (file): DroppedFile => ({
          fileName: file.name,
          mimeType: file.type || "application/octet-stream",
          size: file.size,
          readBytes: async () => new Uint8Array(await file.arrayBuffer()),
        }),
      );
      if (files.length) latest.current(files);
    };
    element.addEventListener("dragenter", enter);
    element.addEventListener("dragover", overHandler);
    element.addEventListener("dragleave", leave);
    element.addEventListener("drop", drop);
    return () => {
      element.removeEventListener("dragenter", enter);
      element.removeEventListener("dragover", overHandler);
      element.removeEventListener("dragleave", leave);
      element.removeEventListener("drop", drop);
    };
  }, [enabled, ref]);
  return over;
}
