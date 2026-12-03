// Kept free of Zod so configuration code can read tool groups without loading the wire schemas.
// Paseo #11189: one "Enable tools" switch (JAgentDesk keeps `mcp.injectIntoAgents` as its value)
// with groups for the core JAgentDesk tools. Browser tools and the spec 36 built-ins that give
// agents tools are their own groups through the built-in plugin switches (spec 04 §27b).
export const BUILTIN_TOOL_GROUPS = ["orchestration", "schedules", "changeRequests"] as const;

export type BuiltInToolGroup = (typeof BUILTIN_TOOL_GROUPS)[number];

export const DEFAULT_DAEMON_TOOL_GROUPS = {
  orchestration: true,
  schedules: true,
  changeRequests: true,
} as const satisfies Record<BuiltInToolGroup, boolean>;

/** The core tools each group switches off. Tools in no group follow only the main switch. */
export const BUILTIN_TOOL_GROUP_BY_TOOL: Readonly<Record<string, BuiltInToolGroup>> = {
  list_hosts: "orchestration",
  create_workspace: "orchestration",
  list_workspaces: "orchestration",
  archive_workspace: "orchestration",
  rename_workspace: "orchestration",
  update_workspace: "orchestration",
  create_agent: "orchestration",
  send_agent_prompt: "orchestration",
  get_agent_status: "orchestration",
  get_agent_activity: "orchestration",
  list_agents: "orchestration",
  cancel_agent: "orchestration",
  archive_agent: "orchestration",
  kill_agent: "orchestration",
  update_agent: "orchestration",
  set_agent_mode: "orchestration",
  list_pending_permissions: "orchestration",
  respond_to_permission: "orchestration",
  list_providers: "orchestration",
  list_models: "orchestration",
  list_profiles: "orchestration",
  inspect_provider: "orchestration",
  list_workspace_scripts: "orchestration",
  start_workspace_script: "orchestration",
  stop_workspace_script: "orchestration",
  list_terminals: "orchestration",
  create_terminal: "orchestration",
  kill_terminal: "orchestration",
  capture_terminal: "orchestration",
  send_terminal_keys: "orchestration",
  create_schedule: "schedules",
  create_heartbeat: "schedules",
  delete_heartbeat: "schedules",
  list_schedules: "schedules",
  inspect_schedule: "schedules",
  pause_schedule: "schedules",
  resume_schedule: "schedules",
  delete_schedule: "schedules",
  update_schedule: "schedules",
  schedule_logs: "schedules",
  run_schedule_once: "schedules",
  subscribe_change_request: "changeRequests",
  unsubscribe_change_request: "changeRequests",
};

export type DaemonToolGroups = Partial<Record<BuiltInToolGroup, boolean>>;

/** Whether `toolName` passes the host's tool groups; unknown tools always pass. */
export function isToolInEnabledGroup(
  toolName: string,
  groups: DaemonToolGroups | undefined,
): boolean {
  const group = BUILTIN_TOOL_GROUP_BY_TOOL[toolName];
  if (!group) return true;
  return groups?.[group] ?? DEFAULT_DAEMON_TOOL_GROUPS[group];
}
