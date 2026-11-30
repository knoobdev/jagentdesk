import type { RefObject } from "react";
import type { View } from "react-native";

// Dropping files from the computer onto the Files tab is a web feature (`file-drop.web.ts`);
// phones use the picker.

export interface DroppedFile {
  fileName: string;
  mimeType: string;
  size: number;
  readBytes(): Promise<Uint8Array>;
}

export function useFileDropTarget(
  _ref: RefObject<View | null>,
  _enabled: boolean,
  _onDrop: (files: DroppedFile[]) => void,
): boolean {
  return false;
}
