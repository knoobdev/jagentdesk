import {
  filesPanelRegistration,
  ledgerPanelRegistration,
  progressPanelRegistration,
  changesTreePanelRegistration,
  pullRequestPanelRegistration,
} from "./explorer-panels";
import { agentPanelRegistration } from "@/panels/agent-panel";
import { browserPanelRegistration } from "@/desktop/browser/panel";
import { commitDiffPanelRegistration, workingDiffPanelRegistration } from "@/panels/diff-panel";
import { draftPanelRegistration } from "@/panels/draft-panel";
import { filePanelRegistration } from "@/panels/file-panel";
import { registerPanel } from "@/panels/panel-registry";
import { setupPanelRegistration } from "@/panels/setup-panel";
import { terminalPanelRegistration } from "@/panels/terminal-panel";
import { providerSubagentPanelRegistration } from "@/panels/provider-subagent-panel";
import { pluginPanelRegistration } from "@/plugins/workspace-panels/panel";
import { builtinInspectorPanelRegistration } from "@/panels/builtin-inspector-panel";
import { backgroundWorkPanelRegistration } from "@/background-work/panel";

let panelsRegistered = false;

export function ensurePanelsRegistered(): void {
  if (panelsRegistered) {
    return;
  }
  registerPanel(filesPanelRegistration);
  registerPanel(changesTreePanelRegistration);
  registerPanel(pullRequestPanelRegistration);
  registerPanel(ledgerPanelRegistration);
  registerPanel(progressPanelRegistration);
  registerPanel(draftPanelRegistration);
  registerPanel(agentPanelRegistration);
  registerPanel(providerSubagentPanelRegistration);
  registerPanel(setupPanelRegistration);
  registerPanel(terminalPanelRegistration);
  registerPanel(browserPanelRegistration);
  registerPanel(filePanelRegistration);
  registerPanel(commitDiffPanelRegistration);
  registerPanel(workingDiffPanelRegistration);
  registerPanel(pluginPanelRegistration);
  registerPanel(builtinInspectorPanelRegistration);
  registerPanel(backgroundWorkPanelRegistration);
  panelsRegistered = true;
}
