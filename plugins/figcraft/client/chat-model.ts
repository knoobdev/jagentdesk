import { MAX_EXPLICIT_AGENT_TITLE_CHARS } from "@jagentdesk/protocol/agent-title-limits";

// The FigCraft screen's agent (spec 48.2): one agent per host, created on the first send as
// "FigCraft agent", whose messages carry the open design as a hidden attachment. Pure, so the
// view stays thin and the rules are unit-tested.

/** Marks the agent the FigCraft screen created on this host. */
export const FIGCRAFT_AGENT_LABEL = "jagentdesk.figcraft";
export const FIGCRAFT_AGENT_TITLE = "FigCraft agent".slice(0, MAX_EXPLICIT_AGENT_TITLE_CHARS);
export const FIGCRAFT_CONTEXT_TITLE = "Design";

export interface ChatAgentLike {
  id: string;
  title: string | null;
  archivedAt?: Date | null;
  lastActivityAt: Date;
  labels?: Readonly<Record<string, string>> | null;
}

export interface DesignContext {
  path: string;
  name: string;
  /** Figma file key for a Figma working copy. */
  figmaFileKey?: string | null;
}

/** One line naming the design the user has open, so the agent edits the right file. */
export function designContextLine(design: DesignContext | null): string {
  if (!design)
    return "[FigCraft: no design is open. Create one in the workspace with the mcp__figcraft__* tools.]";
  const figma = design.figmaFileKey
    ? ` · working copy of Figma file ${design.figmaFileKey} (the user saves it to Figma with Save to Figma)`
    : "";
  return `[FigCraft design open: "${design.name}" at ${design.path}${figma} — open it with mcp__figcraft__open_file, edit with the mcp__figcraft__* tools, save with mcp__figcraft__save_file to the same path]`;
}

export function designContextAttachment(design: DesignContext | null) {
  return {
    type: "text" as const,
    mimeType: "text/plain" as const,
    title: FIGCRAFT_CONTEXT_TITLE,
    text: designContextLine(design),
  };
}

export function figcraftAgentSystemPrompt(): string {
  return [
    "You are the FigCraft agent in JAgentDesk: you design interfaces with FigCraft.",
    "Use the mcp__figcraft__* tools: open_file to load a .figcraft design, create_node / set_properties /",
    "run_command / batch to change it, screenshot or export to look at the result, save_file to write it back.",
    "Every message names the design the user has open; save to that path so their editor shows the change.",
    "Never claim a change reached Figma: saving to Figma is the user's Save to Figma button.",
  ].join("\n");
}

/** The most recently active, non-archived agent the FigCraft screen created. */
export function findFigcraftAgent<A extends ChatAgentLike>(
  agents: Iterable<A> | undefined,
): A | null {
  let latest: A | null = null;
  for (const agent of agents ?? []) {
    if (agent.archivedAt) continue;
    if (agent.labels?.[FIGCRAFT_AGENT_LABEL] !== "screen") continue;
    if (!latest || agent.lastActivityAt > latest.lastActivityAt) latest = agent;
  }
  return latest;
}
