import React, { type ReactNode, useEffect, useState } from "react";
import { ActionRegistryProvider } from "@/actions";
import { KeybindingRegistryProvider } from "@/keyboard";
import { createCoreRegistries } from "../internal/provider";

/**
 * The action and keybinding registries `CoreActionsProvider` gives every screen at the app root,
 * with every core action and default binding, for tests that mount part of the tree on its own.
 * Overlays (Combobox, menus, sheets, lightboxes) register through them and throw without one.
 */
export function TestActionRegistries({ children }: { children: ReactNode }) {
  const [core] = useState(() => createCoreRegistries());
  useEffect(() => () => core.keybindings.dispose(), [core]);
  return (
    <ActionRegistryProvider actions={core.actions} scopes={core.scopes}>
      <KeybindingRegistryProvider keybindings={core.keybindings}>
        {children}
      </KeybindingRegistryProvider>
    </ActionRegistryProvider>
  );
}
