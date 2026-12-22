/**
 * Archived agents: the agents a workspace closed, fetched from its host so they can be opened
 * again. Integration point: the workspace header menu (`useArchivedAgentsMenu`).
 */
export type { ArchivedAgent } from "./internal/fetch";
export { useCanListArchivedAgents, type WorkspaceRef } from "./internal/use-archived-agents";
export { useArchivedAgentsMenu, type ArchivedAgentsMenu } from "./internal/menu";
export { openArchivedAgent } from "./internal/open";
