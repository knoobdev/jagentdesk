import type { ComponentProps } from "react";
import { CompactHeaderTitlePortal } from "@/components/gumloop-shell/compact-title-slot";
import { MobileWorkspaceTabSwitcher } from "./tab-switcher";

export { MobileWorkspaceTabSwitcher } from "./tab-switcher";

type TabSwitcherProps = Omit<
  ComponentProps<typeof MobileWorkspaceTabSwitcher>,
  "placement" | "trailingContent"
>;

/**
 * The phone top bar's title for the focused workspace: the workspace name opens the tab
 * switcher. Only the focused workspace portals, so retained workspaces never stack titles.
 */
export function CompactWorkspaceHeaderTitle({
  enabled,
  ...switcher
}: TabSwitcherProps & { enabled: boolean }) {
  return (
    <CompactHeaderTitlePortal enabled={enabled}>
      <MobileWorkspaceTabSwitcher placement="header" {...switcher} />
    </CompactHeaderTitlePortal>
  );
}
