import { serializeJAgentDeskToolInputParameters } from "./jagentdesk-tool-serialization.js";
import { groupTools, type ToolGroup } from "./tool-areas.js";
import type { JAgentDeskToolCatalog } from "./types.js";

/**
 * Model gateway: an OpenAI-compatible `/v1/chat/completions` that sits between a provider CLI
 * (Pi, OpenCode, Codex with a custom provider, any ACP agent) and a small model's own server
 * (llama.cpp, vLLM, LM Studio), for hosts that run grouped tools.
 *
 * Why it exists. Claude Code keeps a large tool set usable by working at the request layer: the
 * API defers tool definitions (`defer_loading`) and loads them on demand (`tool_reference`), and
 * the harness decides what each request carries. A daemon that only serves tools over MCP has no
 * say in the request another CLI sends, so with a small model three things go wrong that no tool
 * description fixes: it answers in text instead of calling a tool, it names an action without
 * having read that group's actions, and it repeats a wrong guess after being shown the list.
 * Here the daemon does own the request:
 *
 *  1. Stage one. The model must call something (`tool_choice: "required"`): one of the CLI's own
 *     tools, one JAgentDesk group (shown by name and description only), or the way out, after
 *     which it answers in plain text. Choosing among a few described areas is what a small model
 *     gets right. The way out is kept narrow, because a small model takes a wide one instead of
 *     working (measured: offered "reply to the user" or "no tool needed", it answered questions
 *     about the project from nothing). Right after a user message it is `small_talk` only; after
 *     a tool result it is `finish`.
 *  2. Stage two, only when a group was chosen. The same conversation is sent again with that
 *     group's real tools as native tool definitions, and the model must call one.
 *  3. The CLI receives a single ordinary tool call, `<group>_tools({action, arguments})`, which
 *     it runs through the daemon as usual. The CLI never sees the two stages.
 *
 * Nothing here reads what the user wrote; the model makes both choices.
 */

type Json = Record<string, unknown>;

interface ChatTool {
  type: "function";
  function: { name: string; description?: string; parameters?: unknown };
}

interface ToolCall {
  id?: string;
  type?: string;
  function: { name: string; arguments: string };
}

interface UpstreamResult {
  message: { role: "assistant"; content: string | null; tool_calls?: ToolCall[] };
  finishReason: string;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  model: string;
}

export interface ModelGatewayOptions {
  /** Base URL of the model server, including `/v1`. */
  upstream: string;
  /**
   * Offer `small_talk` right after a user message (asked twice before it is believed). Off by
   * default: the 0.6B model it was measured on took it for questions about the project both
   * times and answered them from nothing. Off, a user message always leads to one tool call
   * first, and the model can stop after its result.
   */
  smallTalk?: boolean;
  /**
   * Text the model's turn is started with whenever a tool call is required, so the call begins at
   * its first token. `tool_choice: "required"` alone still lets some servers write prose before
   * the call (llama.cpp does, for Qwen and other Hermes-format models), and a small model then
   * writes prose until it runs out of tokens: on the measured model that was the cause of most
   * requests that ended with no call. For Hermes-format models (Qwen, Hermes): `<tool_call>`.
   * Depends on the model's chat format, so it is unset by default.
   */
  forcedCallPrefill?: string;
  apiKey?: string;
  fetchImpl?: typeof fetch;
}

export interface GatewayOutcome {
  /** What was done, for logs and tests. */
  route: "passthrough" | "native-tool" | "reply" | "group" | "group-unresolved";
  group?: string;
  action?: string;
  stages: number;
  completion: Json;
}

const NO_INPUT = { type: "object", properties: {}, additionalProperties: false };

export const AREA_TOOL = "jagentdesk";
/** Enough for any JAgentDesk tool's arguments; stops a call that never closes. */
const STAGE_TWO_MAX_TOKENS = 700;
const STAGE_ONE_FIRST_TRY_TOKENS = 300;

export const SMALL_TALK_TOOL = "small_talk";
export const FINISH_TOOL = "finish";

export function modelGatewaySmallTalk(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.JAGENTDESK_MODEL_GATEWAY_SMALL_TALK === "1";
}

export function modelGatewayPrefill(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.JAGENTDESK_MODEL_GATEWAY_FORCED_CALL_PREFILL || undefined;
}

export function modelGatewayUpstream(env: NodeJS.ProcessEnv = process.env): string | null {
  const value = env.JAGENTDESK_MODEL_GATEWAY_UPSTREAM?.trim();
  return value ? value.replace(/\/+$/, "") : null;
}

/** A client may prefix an MCP tool's name (`mcp__jagentdesk__browser_tools`): match on the end. */
function groupForClientName(groups: ToolGroup[], clientName: string): ToolGroup | undefined {
  return groups.find(
    (group) => clientName === group.toolName || clientName.endsWith(`_${group.toolName}`),
  );
}

/** The name the CLI knows a group's tool by. */
function clientToolName(request: Json, groups: ToolGroup[], group: ToolGroup): string | undefined {
  const tools = (Array.isArray(request.tools) ? request.tools : []) as ChatTool[];
  return tools.find((tool) => groupForClientName(groups, tool.function?.name ?? "") === group)?.function.name;
}

/**
 * The tool whose last two calls in the conversation were the same call, word for word. A small
 * model that gets an error back often sends the identical call again, and again. The harness
 * cannot make it think, but it can take that one choice away for the next step.
 */
export function repeatedToolCall(messages: unknown): string | null {
  const calls: string[] = [];
  for (const message of Array.isArray(messages) ? messages : []) {
    const entry = message as { role?: string; tool_calls?: ToolCall[] };
    if (entry.role === "user") calls.length = 0;
    if (entry.role !== "assistant") continue;
    for (const call of entry.tool_calls ?? []) {
      calls.push(`${call.function.name}\u0000${call.function.arguments}`);
    }
  }
  const last = calls.at(-1);
  return calls.length >= 2 && last === calls.at(-2) ? last!.split("\u0000")[0]! : null;
}

/** A request that must end in a tool call. */
function forced(request: Json, options: ModelGatewayOptions, extra: Json): Json {
  const messages = Array.isArray(request.messages) ? request.messages : [];
  return {
    ...request,
    ...extra,
    tool_choice: "required",
    ...(options.forcedCallPrefill
      ? { messages: [...messages, { role: "assistant", content: options.forcedCallPrefill }] }
      : {}),
  };
}

async function callUpstream(
  options: ModelGatewayOptions,
  body: Json,
  signal?: AbortSignal,
): Promise<UpstreamResult> {
  const response = await (options.fetchImpl ?? fetch)(`${options.upstream}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(options.apiKey ? { authorization: `Bearer ${options.apiKey}` } : {}),
    },
    body: JSON.stringify({ ...body, stream: false }),
    ...(signal ? { signal } : {}),
  });
  const json = (await response.json()) as {
    choices?: Array<{ message?: UpstreamResult["message"]; finish_reason?: string }>;
    usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
      prompt_tokens_details?: { cached_tokens?: number };
    };
    model?: string;
    error?: { message?: string };
  };
  if (!response.ok || !json.choices?.[0]?.message) {
    throw new Error(json.error?.message ?? `Model server answered ${response.status}`);
  }
  return {
    message: json.choices[0].message,
    finishReason: json.choices[0].finish_reason ?? "stop",
    promptTokens: json.usage?.prompt_tokens ?? 0,
    completionTokens: json.usage?.completion_tokens ?? 0,
    cachedTokens: json.usage?.prompt_tokens_details?.cached_tokens ?? 0,
    model: json.model ?? "",
  };
}

function completion(
  results: UpstreamResult[],
  message: UpstreamResult["message"],
  finishReason: string,
): Json {
  const sum = (pick: (result: UpstreamResult) => number) =>
    results.reduce((total, result) => total + pick(result), 0);
  return {
    id: `chatcmpl-jad-${Date.now().toString(36)}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: results.at(-1)?.model ?? "",
    choices: [{ index: 0, message, finish_reason: finishReason }],
    usage: {
      prompt_tokens: sum((result) => result.promptTokens),
      completion_tokens: sum((result) => result.completionTokens),
      total_tokens: sum((result) => result.promptTokens + result.completionTokens),
      prompt_tokens_details: { cached_tokens: sum((result) => result.cachedTokens) },
    },
  };
}

/** Above this many characters of definitions, stage two is sent lean. */
const STAGE_TWO_FULL_CHARS = 8000;

function firstSentence(text: string): string {
  const cut = text.search(/[.\n]/);
  return (cut === -1 ? text : text.slice(0, cut)).trim();
}

/**
 * The arguments a small model is shown in a lean group: the required ones, plus optional ones it
 * cannot get wrong (a closed set of values, or true/false). Shown an optional free-form argument
 * such as an id, it makes a value up, and the call is refused for it; left out, the tool's own
 * default applies. Seen on a real Pi turn: `browser_navigate` with an invented `browserId`.
 */
function requiredArguments(schema: unknown): unknown {
  if (!schema || typeof schema !== "object") return schema;
  const object = schema as { properties?: Record<string, Json>; required?: string[] };
  if (!object.properties) return schema;
  const required = new Set(object.required ?? []);
  const kept = Object.entries(object.properties).filter(
    ([key, value]) => required.has(key) || Array.isArray(value.enum) || value.type === "boolean",
  );
  return { ...object, properties: Object.fromEntries(kept) };
}

/** A JSON schema with the prose removed: names, types, enums and what is required stay. */
function withoutDescriptions(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(withoutDescriptions);
  if (!schema || typeof schema !== "object") return schema;
  return Object.fromEntries(
    Object.entries(schema as Json)
      .filter(([key, value]) => !(key === "description" && typeof value === "string") && key !== "$schema")
      .map(([key, value]) => [key, withoutDescriptions(value)]),
  );
}

function parseArguments(raw: string | undefined): Json {
  try {
    const parsed: unknown = JSON.parse(raw || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Json) : {};
  } catch {
    return {};
  }
}

/**
 * One chat completion for the CLI. Requests without JAgentDesk group tools, and requests where
 * the CLI already set `tool_choice`, go to the model server unchanged.
 */
export async function routeChatCompletion(
  request: Json,
  catalog: JAgentDeskToolCatalog,
  options: ModelGatewayOptions,
  signal?: AbortSignal,
): Promise<GatewayOutcome> {
  const groups = groupTools(catalog.tools.values());
  const tools = (Array.isArray(request.tools) ? request.tools : []) as ChatTool[];
  const clientGroupTools = tools.filter((tool) => groupForClientName(groups, tool.function?.name ?? ""));
  if (clientGroupTools.length === 0 || request.tool_choice !== undefined) {
    const result = await callUpstream(options, request, signal);
    return {
      route: "passthrough",
      stages: 1,
      completion: completion([result], result.message, result.finishReason),
    };
  }

  const messages = Array.isArray(request.messages) ? (request.messages as Array<{ role?: string }>) : [];
  const afterToolResult = messages.at(-1)?.role === "tool";
  // Stage one: the CLI's own tools as they are, and one tool that names the JAgentDesk area. The
  // areas are one list inside one tool with a closed set of answers: measured on the same small
  // model, that was chosen from more reliably than the same areas offered as nineteen tools.
  const repeated = repeatedToolCall(request.messages);
  const offered = clientGroupTools
    .filter((tool) => tool.function.name !== repeated)
    .map((tool) => groupForClientName(groups, tool.function.name)!);
  const stageOneTools: ChatTool[] = [
    ...tools.filter((tool) => !clientGroupTools.includes(tool) && tool.function.name !== repeated),
    {
      type: "function",
      function: {
        name: AREA_TOOL,
        description:
          "Use a JAgentDesk tool. Choose the area the user's request belongs to:\n" +
          offered.map((group) => `- ${group.id}: ${group.about}`).join("\n"),
        parameters: {
          type: "object",
          properties: { area: { type: "string", enum: offered.map((group) => group.id) } },
          required: ["area"],
          additionalProperties: false,
        },
      },
    },
    ...(afterToolResult
      ? [
          {
            type: "function" as const,
            function: {
              name: FINISH_TOOL,
              description:
                "The tool results above already give what the user asked for, or show it cannot be done. Stop calling tools and tell the user.",
              parameters: NO_INPUT,
            },
          },
        ]
      : options.smallTalk
        ? [
            {
              type: "function" as const,
              function: {
                name: SMALL_TALK_TOOL,
                description:
                  "The user is only greeting, thanking or saying goodbye. There is nothing to do and nothing to look up.",
                parameters: NO_INPUT,
              },
            },
          ]
        : []),
  ];
  // A choice of area is a dozen tokens and most CLI tool calls are short, so the first try is
  // capped: a small model sometimes pads a constrained call with blank space until the limit, and
  // no call comes back. Only when the cap was hit is the request sent again with the CLI's own limit.
  const stageOne = forced(request, options, { tools: stageOneTools });
  let first = await callUpstream(options, { ...stageOne, max_tokens: STAGE_ONE_FIRST_TRY_TOKENS }, signal);
  const spent: UpstreamResult[] = [];
  if (!first.message.tool_calls?.[0] && first.finishReason === "length") {
    spent.push(first);
    first = await callUpstream(options, stageOne, signal);
  }
  const call = first.message.tool_calls?.[0];
  if (!call) {
    if (first.message.content?.trim()) {
      return {
        route: "reply",
        stages: spent.length + 1,
        completion: completion([...spent, first], first.message, first.finishReason),
      };
    }
    // Neither a call nor a word came back. The CLI must not be handed an empty turn: ask once
    // more, in plain text, for what to tell the user.
    const { tools: _tools, ...withoutTools } = request;
    const said = await callUpstream(options, withoutTools, signal);
    return {
      route: "reply",
      stages: spent.length + 2,
      completion: completion(
        [...spent, first, said],
        { role: "assistant", content: said.message.content ?? "" },
        "stop",
      ),
    };
  }
  if (call.function.name === SMALL_TALK_TOOL) {
    // The costly mistake for a small model is to talk when it should work, so this one choice is
    // asked a second time, as a plain either-or. Only if it says "talk" again does it get to.
    const confirm = await callUpstream(
      options,
      forced(request, options, { tools: CONFIRM_TOOLS }),
      signal,
    );
    if (confirm.message.tool_calls?.[0]?.function.name !== "just_talking") {
      const work = await callUpstream(
        options,
        forced(request, options, {
          tools: stageOneTools.filter((tool) => tool.function.name !== SMALL_TALK_TOOL),
        }),
        signal,
      );
      const workCall = work.message.tool_calls?.[0];
      if (workCall) {
        return finishFromStageOne(request, groups, [...spent, first, confirm, work], workCall, options, signal);
      }
    }
    return finishFromStageOne(request, groups, [...spent, confirm, first], call, options, signal);
  }
  return finishFromStageOne(request, groups, [...spent, first], call, options, signal);
}

const CONFIRM_TOOLS: ChatTool[] = [
  {
    type: "function",
    function: {
      name: "needs_work",
      description:
        "The user wants something done, checked, found, opened, run, changed or explained about this project, its code or files, this machine, a web page, a device, a schedule, an issue or anything else that has to be looked at.",
      parameters: NO_INPUT,
    },
  },
  {
    type: "function",
    function: {
      name: "just_talking",
      description: "The user only says hello, thanks or goodbye, with no request in it.",
      parameters: NO_INPUT,
    },
  },
];

async function finishFromStageOne(
  request: Json,
  groups: ToolGroup[],
  before: UpstreamResult[],
  call: ToolCall,
  options: ModelGatewayOptions,
  signal?: AbortSignal,
): Promise<GatewayOutcome> {
  const first = before.at(-1)!;
  if (call.function.name === SMALL_TALK_TOOL || call.function.name === FINISH_TOOL) {
    // The answer itself is written as ordinary text, without tools in the way.
    const { tools: _tools, ...withoutTools } = request;
    const reply = await callUpstream(options, withoutTools, signal);
    return {
      route: "reply",
      stages: before.length + 1,
      completion: completion(
        [...before, reply],
        { role: "assistant", content: reply.message.content ?? "" },
        "stop",
      ),
    };
  }
  const area = call.function.name === AREA_TOOL ? parseArguments(call.function.arguments).area : null;
  const group = groups.find((candidate) => candidate.id === area);
  const clientTool = group && clientToolName(request, groups, group);
  if (!group || !clientTool) {
    return {
      route: "native-tool",
      stages: before.length,
      completion: completion(before, { ...first.message, tool_calls: [call] }, "tool_calls"),
    };
  }

  // Stage two: that group's real tools, natively, and one of them must be called. A large group
  // is sent lean (first sentence, no per-argument prose): thirty full definitions are 9k tokens,
  // more than many small models' whole context, and the choice is made on names and first lines.
  const fullSize = group.tools.reduce(
    (total, tool) =>
      total + tool.description.length + JSON.stringify(serializeJAgentDeskToolInputParameters(tool)).length,
    0,
  );
  const lean = fullSize > STAGE_TWO_FULL_CHARS;
  const stageTwoTools: ChatTool[] = group.tools.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: lean ? firstSentence(tool.description) : tool.description,
      parameters: lean
        ? requiredArguments(withoutDescriptions(serializeJAgentDeskToolInputParameters(tool)))
        : serializeJAgentDeskToolInputParameters(tool),
    },
  }));
  const second = await callUpstream(
    options,
    forced(request, options, {
      tools: stageTwoTools,
      max_tokens: Math.min(Number(request.max_tokens) || STAGE_TWO_MAX_TOKENS, STAGE_TWO_MAX_TOKENS),
    }),
    signal,
  );
  const picked = second.message.tool_calls?.[0];
  const action = picked && group.tools.find((tool) => tool.name === picked.function.name);
  const outward: ToolCall = {
    id: picked?.id ?? call.id ?? `call_${Date.now().toString(36)}`,
    type: "function",
    function: {
      name: clientTool,
      // No action named: the group tool answers with its action list, and the model tries again.
      arguments: JSON.stringify(
        action ? { action: action.name, arguments: parseArguments(picked.function.arguments) } : {},
      ),
    },
  };
  return {
    route: action ? "group" : "group-unresolved",
    group: group.id,
    ...(action ? { action: action.name } : {}),
    stages: before.length + 1,
    completion: completion(
      [...before, second],
      { role: "assistant", content: null, tool_calls: [outward] },
      "tool_calls",
    ),
  };
}

/** The completion as server-sent events, for a CLI that asked for `stream: true`. */
export function completionAsEvents(completionBody: Json, includeUsage: boolean): string[] {
  const choice = (completionBody.choices as Array<{ message: UpstreamResult["message"]; finish_reason: string }>)[0]!;
  const base = {
    id: completionBody.id,
    object: "chat.completion.chunk",
    created: completionBody.created,
    model: completionBody.model,
  };
  const delta: Json = { role: "assistant" };
  if (choice.message.content) delta.content = choice.message.content;
  if (choice.message.tool_calls) {
    delta.tool_calls = choice.message.tool_calls.map((call, index) => ({ index, ...call }));
  }
  const events = [
    { ...base, choices: [{ index: 0, delta, finish_reason: null }] },
    { ...base, choices: [{ index: 0, delta: {}, finish_reason: choice.finish_reason }] },
    ...(includeUsage ? [{ ...base, choices: [], usage: completionBody.usage }] : []),
  ];
  return [...events.map((event) => `data: ${JSON.stringify(event)}\n\n`), "data: [DONE]\n\n"];
}
