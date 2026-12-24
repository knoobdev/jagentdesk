import { z } from "zod";

import { serializeJAgentDeskToolInputParameters } from "./jagentdesk-tool-serialization.js";
import { guardPolling } from "./poll-guard.js";
import type {
  JAgentDeskToolCatalog,
  JAgentDeskToolDefinition,
  JAgentDeskToolExecutionContext,
  JAgentDeskToolResult,
} from "./types.js";

/**
 * Grouped tools: instead of every tool the host has (two hundred and more, 26k to 49k tokens on
 * each request), the agent is given one tool per area of work: `browser_tools`, `device_tools`,
 * `terminal_tools` and so on. Each takes `action` (one of that area's tool names) and `arguments`.
 *
 * Why this shape. Measured on a 0.6B model with the real catalog: it cannot hold the full list at
 * all; shown a short list plus a search tool it never searches, it calls the nearest tool it can
 * see; asked first for the area and then shown only that area's tools, it is right most of the
 * time. A model does not go looking for a tool whose name it cannot see, so every name stays
 * visible here (in the `action` enum), and nothing unrelated is listed beside it to be mistaken
 * for it. The listed set never changes during a conversation, so prompt caches are not disturbed
 * and nothing depends on a client re-reading the tool list.
 *
 * The groups are made from tool names (code identifiers), never from what the user wrote.
 *
 * Two modes, by `JAGENTDESK_TOOL_AREAS`:
 * - `1` (direct): each group tool lists its action names, so a capable model runs an action in one
 *   call. About 4.4k tokens for a host with 246 tools.
 * - `guided`: for small models. The action names are not listed; the model only chooses the area,
 *   which is the choice it gets right. The first call answers with that area's actions, one line
 *   each, and the second call names one. About 1.6k tokens. The same small model that names the
 *   wrong action in one step from a long list of bare names does better reading a short list of
 *   described ones.
 */

export type ToolGroupsMode = "off" | "direct" | "guided";

export function toolGroupsMode(env: NodeJS.ProcessEnv = process.env): ToolGroupsMode {
  const value = env.JAGENTDESK_TOOL_AREAS;
  return value === "guided" ? "guided" : value === "1" || value === "direct" ? "direct" : "off";
}

export function toolGroupsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return toolGroupsMode(env) !== "off";
}

interface GroupSpec {
  id: string;
  /** What a person wants when this is the right group, said plainly. */
  about: string;
  owns: (name: string) => boolean;
  /** Listed first in the group: the tools reached for most. Small models favour what comes first. */
  lead?: string[];
}

const named = (...names: string[]) => {
  const set = new Set(names);
  return (name: string) => set.has(name);
};

/** First match wins. A tool no spec owns goes to a group named after its prefix. */
const GROUP_SPECS: GroupSpec[] = [
  {
    id: "code",
    about:
      "Questions about this project's source code: where a function, class or symbol is defined (find_symbol), which folders and files the project has (project_map), what is inside one file (file_outline).",
    owns: named("project_map", "find_symbol", "file_outline"),
  },
  {
    id: "browser",
    about:
      "Web pages in the built-in browser: open a URL, read the page, click, type into inputs, scroll, reload, screenshot of the page, console errors. Use it to test a web app.",
    lead: [
      "browser_navigate",
      "browser_new_tab",
      "browser_snapshot",
      "browser_click",
      "browser_fill",
      "browser_screenshot",
    ],
    owns: (name) => name.startsWith("browser_"),
  },
  {
    id: "device",
    about:
      "Paired devices (a phone or another computer linked to this host): list them, screenshot of the device, shell command on the device, copy files to or from it, tap and type.",
    lead: ["device_list", "device_screenshot", "device_shell"],
    owns: (name) => name.startsWith("device_"),
  },
  {
    id: "remote",
    about:
      "Other machines over SSH and remote jobs: run a command or the tests on a server, check or wait for a remote job, read files on a server.",
    lead: ["remote_run", "remote_targets", "remote_jobs"],
    owns: (name) => name.startsWith("remote_") || name.startsWith("ssh_"),
  },
  {
    id: "forge",
    about:
      "Pull requests and merge requests on GitHub, GitLab or Bitbucket: list, read the changed files, open, merge.",
    owns: (name) => name.startsWith("forge_"),
  },
  {
    id: "terminal",
    about:
      "Run a command on this machine in a terminal that keeps running: start the backend, frontend or a dev server, run tests, read the output, list or close terminals.",
    lead: ["create_terminal", "send_terminal_keys", "capture_terminal", "list_terminals"],
    owns: (name) => name.includes("terminal") || name.includes("workspace_script"),
  },
  {
    id: "session",
    about:
      "This conversation's own notes: export a handoff so another machine or agent can continue the work, record the goal and decisions, report progress to the user.",
    owns: named("export_handoff", "update_session_ledger", "report_progress"),
  },
  {
    id: "agents",
    about:
      "Other AI agents, on this host or on another host: hand a task or a review to a new agent (Claude, Codex, any provider), send it a message, see how far it is, stop it. Agents on other hosts can be called too: list_hosts gives each host's serverId.",
    lead: ["create_agent", "send_agent_prompt", "get_agent_status", "list_agents", "list_hosts"],
    owns: (name) =>
      /(^|_)agents?(_|$)/.test(name) ||
      name.includes("permission") ||
      name === "list_child_providers" ||
      name === "list_hosts",
  },
  {
    id: "schedule",
    about:
      "Timers and recurring runs: do something every hour, every morning or at a set time (create_schedule), list, pause, resume or delete schedules.",
    lead: ["create_schedule", "list_schedules"],
    owns: (name) =>
      name.includes("schedule") || name.includes("heartbeat") || name.includes("change_request"),
  },
  {
    id: "memory",
    about:
      "Remember things for later conversations: save a fact, rule or preference (remember), look up what was saved before (search_memory).",
    lead: ["remember", "search_memory"],
    owns: (name) => name === "remember" || name.includes("memor") || name.endsWith("_skill"),
  },
  {
    id: "docker",
    about:
      "Docker containers and images: list running containers, read a container's logs, run, stop, build.",
    owns: (name) => name.startsWith("docker_"),
  },
  {
    id: "jira",
    about: "Jira: search issues, read an issue, add a comment, change status, boards and sprints.",
    owns: (name) => name.startsWith("jira_"),
  },
  {
    id: "kubernetes",
    about:
      "Kubernetes clusters and Argo CD: kubectl, cluster list, Argo CD applications, sync and rollback.",
    owns: (name) => /^(kubectl_|cluster_|argocd_)/.test(name),
  },
  {
    id: "database",
    about: "Databases: list connections, run an SQL query, read a schema.",
    owns: (name) => /^(sql_|database_)/.test(name),
  },
  {
    id: "simulator",
    about:
      "Phone simulators and emulators (iOS simulator, Android): boot, install an app build, tap, screenshot.",
    owns: (name) => /^(sim_|android_|sideload_)/.test(name),
  },
  {
    id: "providers",
    about: "Which providers, models and profiles this host has, and their settings.",
    owns: (name) =>
      name.startsWith("provider_") || /^(list|inspect)_(providers?|models|profiles)$/.test(name),
  },
  {
    id: "workspace",
    about:
      "Workspaces: create, list, rename or archive a workspace, ask the user to turn on a host tool group.",
    owns: (name) => name.includes("workspace") || name === "turn_on_host_tools",
  },
];

export interface ToolGroup {
  id: string;
  toolName: string;
  about: string;
  tools: JAgentDeskToolDefinition[];
}

export function groupToolName(id: string): string {
  return `${id}_tools`;
}

function firstSentence(text: string): string {
  const cut = text.search(/[.\n]/);
  return (cut === -1 ? text : text.slice(0, cut)).trim();
}

export function groupTools(tools: Iterable<JAgentDeskToolDefinition>): ToolGroup[] {
  const byId = new Map<string, ToolGroup>();
  const order: string[] = GROUP_SPECS.map((spec) => spec.id);
  for (const tool of tools) {
    const spec = GROUP_SPECS.find((candidate) => candidate.owns(tool.name));
    const id = spec?.id ?? tool.name.split("_")[0]!;
    let group = byId.get(id);
    if (!group) {
      group = { id, toolName: groupToolName(id), about: spec?.about ?? "", tools: [] };
      byId.set(id, group);
      if (!order.includes(id)) order.push(id);
    }
    group.tools.push(tool);
  }
  const groups = order.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
  for (const group of groups) {
    const lead = GROUP_SPECS.find((spec) => spec.id === group.id)?.lead ?? [];
    const rank = (tool: JAgentDeskToolDefinition) => {
      const at = lead.indexOf(tool.name);
      return at === -1 ? lead.length : at;
    };
    group.tools = group.tools.toSorted((a, b) => rank(a) - rank(b));
    if (!group.about) {
      // A plugin's tools this file does not know: described by what the tools say of themselves.
      const lead = group.tools.slice(0, 4).map((tool) => firstSentence(tool.description));
      group.about = `${group.id} tools: ${lead.join("; ")}.`;
    }
  }
  return groups;
}

type JsonSchema = {
  type?: string | string[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  enum?: unknown[];
  items?: JsonSchema;
  description?: string;
};

function typeLabel(schema: JsonSchema | undefined): string {
  if (!schema) return "any";
  if (schema.enum) return schema.enum.map((value) => JSON.stringify(value)).join("|");
  const type = Array.isArray(schema.type) ? schema.type.join("|") : schema.type;
  if (type === "array") return `${typeLabel(schema.items)}[]`;
  return type ?? "any";
}

/** One tool on one or two lines: `name(required*: type, optional: type) — what it does`. */
export function renderSignature(tool: JAgentDeskToolDefinition, descriptionChars = 160): string {
  const schema = serializeJAgentDeskToolInputParameters(tool) as JsonSchema;
  const required = new Set(schema.required ?? []);
  const fields = Object.entries(schema.properties ?? {})
    .toSorted((a, b) => Number(required.has(b[0])) - Number(required.has(a[0])))
    .slice(0, 8)
    .map(([key, value]) => `${key}${required.has(key) ? "*" : ""}: ${typeLabel(value)}`);
  const lead = firstSentence(tool.description).slice(0, descriptionChars);
  return `${tool.name}(${fields.join(", ")}) — ${lead}`;
}

function text(value: string, isError = false): JAgentDeskToolResult {
  return { content: [{ type: "text", text: value }], ...(isError ? { isError: true } : {}) };
}

/** A call written out for the first action, so the shape to copy is on the page. */
function exampleCall(tool: JAgentDeskToolDefinition): string {
  const schema = serializeJAgentDeskToolInputParameters(tool) as JsonSchema;
  const args = Object.fromEntries(
    (schema.required ?? [])
      .slice(0, 3)
      .map((key) => [key, `<${typeLabel(schema.properties?.[key])}>`]),
  );
  return JSON.stringify({ action: tool.name, arguments: args });
}

function groupHelp(group: ToolGroup): string {
  return (
    `${group.toolName} actions (a * marks a required argument):\n` +
    group.tools.map((tool) => `- ${renderSignature(tool)}`).join("\n") +
    `\n\nNow call ${group.toolName} again with "action" set to the one name above that does what ` +
    `the user asked, and "arguments" set to its arguments. Like this: ${exampleCall(group.tools[0]!)}\n` +
    `If none of these does it, call another *_tools tool instead.`
  );
}

/** The tool an action names: its exact name, or that name without the group's prefix. */
function resolveAction(group: ToolGroup, action: string): JAgentDeskToolDefinition | undefined {
  const exact = group.tools.find((tool) => tool.name === action);
  if (exact) return exact;
  const loose = group.tools.filter(
    (tool) => tool.name.endsWith(`_${action}`) || tool.name.startsWith(`${action}_`),
  );
  return loose.length === 1 ? loose[0] : undefined;
}

function actionHelp(group: ToolGroup, tool: JAgentDeskToolDefinition, reason?: string): string {
  const schema = JSON.stringify(serializeJAgentDeskToolInputParameters(tool));
  return (
    (reason ? `${tool.name} did not run: ${reason}\n\n` : "") +
    `${renderSignature(tool, 400)}\n` +
    `arguments schema: ${schema.length > 1800 ? `${schema.slice(0, 1800)}…` : schema}\n\n` +
    `Call ${group.toolName} again with action "${tool.name}" and the corrected "arguments".`
  );
}

function hasRequiredInput(tool: JAgentDeskToolDefinition): boolean {
  const schema = serializeJAgentDeskToolInputParameters(tool) as JsonSchema;
  return (schema.required ?? []).length > 0;
}

function groupDefinition(
  group: ToolGroup,
  groups: ToolGroup[],
  inner: JAgentDeskToolCatalog,
  mode: ToolGroupsMode,
): JAgentDeskToolDefinition {
  const names = group.tools.map((tool) => tool.name) as [string, ...string[]];
  const guided = mode === "guided";
  return {
    name: group.toolName,
    title: `${group.id} tools`,
    description: guided
      ? `${group.about} Call it first with no input: it answers with its actions. Then call it ` +
        `again with "action" and "arguments".`
      : `${group.about} Set "action" to the tool to run and "arguments" to its arguments. ` +
        `Call it with no action to see every action with its arguments.`,
    inputSchema: z.object({
      action: guided
        ? z.string().max(128).optional().describe("An action name from this tool's own list.")
        : z.enum(names).optional(),
      arguments: z.record(z.string(), z.unknown()).optional(),
    }),
    handler: async (input: unknown, context: JAgentDeskToolExecutionContext) => {
      const { action, arguments: provided } = (input ?? {}) as {
        action?: string;
        arguments?: Record<string, unknown>;
      };
      if (!action) return text(groupHelp(group));
      const tool = resolveAction(group, action);
      if (!tool) {
        // The right name in the wrong group still gets through: say where it lives.
        const home = groups.find((candidate) =>
          candidate.tools.some((item) => item.name === action),
        );
        return text(
          home
            ? `"${action}" belongs to ${home.toolName}. Call ${home.toolName} with action "${action}".`
            : `${group.toolName} has no action "${action}".\n\n${groupHelp(group)}`,
          // In guided mode a guessed name is how the list gets asked for, not a failure.
          !guided || home !== undefined,
        );
      }
      // Arguments put beside `action` instead of under `arguments` are accepted as given.
      const { action: _a, arguments: _b, ...loose } = (input ?? {}) as Record<string, unknown>;
      const args = provided ?? loose;
      if (Object.keys(args).length === 0 && hasRequiredInput(tool)) {
        return text(actionHelp(group, tool));
      }
      try {
        return guardPolling(
          inner,
          tool.name,
          args,
          await inner.executeTool(tool.name, args, context),
        );
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        return text(actionHelp(group, tool, reason), true);
      }
    },
  };
}

/** The catalog an agent is shown when grouped tools are on: one tool per group. */
export function groupedCatalog(
  inner: JAgentDeskToolCatalog,
  mode: ToolGroupsMode = "direct",
): JAgentDeskToolCatalog {
  const groups = groupTools(inner.tools.values());
  const tools = new Map<string, JAgentDeskToolDefinition>();
  for (const group of groups)
    tools.set(group.toolName, groupDefinition(group, groups, inner, mode));
  return {
    tools,
    getTool: (name) => tools.get(name),
    executeTool: async (name, input, context = {}) => {
      const tool = tools.get(name);
      // A direct call by a tool's own name still works, for a client that kept an older list.
      if (!tool) return inner.executeTool(name, input, context);
      return tool.handler(input, context);
    },
  };
}

/** What every provider path shows the agent: the grouped catalog when it is on, else the catalog. */
export function presentedCatalog(
  catalog: JAgentDeskToolCatalog,
  env: NodeJS.ProcessEnv = process.env,
): JAgentDeskToolCatalog {
  const mode = toolGroupsMode(env);
  return mode === "off" ? catalog : groupedCatalog(catalog, mode);
}
