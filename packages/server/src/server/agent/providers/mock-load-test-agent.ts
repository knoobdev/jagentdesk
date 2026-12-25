import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { Logger } from "pino";
import type {
  AgentCapabilityFlags,
  AgentClient,
  AgentOptionControl,
  AgentLaunchContext,
  AgentMode,
  AgentModelDefinition,
  AgentPersistenceHandle,
  AgentPermissionRequest,
  AgentPermissionResponse,
  AgentPermissionResult,
  AgentPromptInput,
  AgentProvider,
  AgentRunOptions,
  AgentRunResult,
  AgentRuntimeInfo,
  AgentSession,
  AgentSessionConfig,
  AgentSlashCommand,
  AgentStreamEvent,
  AgentTimelineItem,
  FetchCatalogOptions,
  ImportableProviderSession,
  ImportProviderSessionContext,
  ImportProviderSessionInput,
  ProviderCatalog,
  SteerActiveTurnOptions,
  SteerResult,
  ToolCallDetail,
  ToolCallTimelineItem,
} from "../agent-sdk-types.js";
import type { AgentBackgroundWorkInput } from "../background-work/index.js";
import type { ProviderSubagentInputEvent } from "../provider-subagents/store.js";
import { importSessionFromPersistence } from "../provider-session-import.js";
import {
  callMockMcpTool,
  listMockMcpTools,
  mockLaunchInstructions,
  mockMcpLaunch,
  parseMockMcpScript,
  type MockMcpLaunch,
  type MockMcpStep,
} from "./mock-mcp-script.js";
import { getAgentProviderDefinition } from "@jagentdesk/protocol/provider-manifest";

export const MOCK_LOAD_TEST_PROVIDER_ID = "mock";
export const MOCK_LOAD_TEST_DEFAULT_MODEL_ID = "five-minute-stream";
const MOCK_LOAD_TEST_COMMAND: AgentSlashCommand = {
  name: "mock",
  description: "Reply without starting a turn",
  argumentHint: "handled-command",
  kind: "command",
};
export const MOCK_LOAD_TEST_HANDLED_COMMAND = `/${MOCK_LOAD_TEST_COMMAND.name} ${MOCK_LOAD_TEST_COMMAND.argumentHint}`;
const MOCK_LOAD_TEST_MODE_ID = "load-test";
const MOCK_LOAD_TEST_DURATION_MS = 5 * 60 * 1000;
const MOCK_LOAD_TEST_INTERVAL_MS = 40;

function getPositiveFeatureInteger(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0;
}
const ONE_PIXEL_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl4Kj8AAAAASUVORK5CYII=";

const CAPABILITIES: AgentCapabilityFlags = {
  supportsStreaming: true,
  supportsSessionPersistence: true,
  supportsSessionListing: true,
  supportsDynamicModes: false,
  supportsMcpServers: false,
  supportsReasoningStream: true,
  supportsToolInvocations: true,
  supportsRewindConversation: true,
  supportsRewindFiles: true,
  supportsRewindBoth: true,
};

const MODELS: AgentModelDefinition[] = [
  {
    provider: MOCK_LOAD_TEST_PROVIDER_ID,
    id: MOCK_LOAD_TEST_DEFAULT_MODEL_ID,
    aliases: ["legacy-five-minute-stream"],
    label: "Five minute stream",
    description:
      "Realistic agent flow streamed as sub-word tokens for five minutes (good for scroll/coalesce debugging).",
    isDefault: true,
    thinkingOptions: [
      { id: "low", label: "Low", isDefault: true },
      { id: "medium", label: "Medium" },
      { id: "high", label: "High" },
    ],
    defaultThinkingOptionId: "low",
    metadata: {
      durationMs: MOCK_LOAD_TEST_DURATION_MS,
      intervalMs: MOCK_LOAD_TEST_INTERVAL_MS,
    },
  },
  {
    provider: MOCK_LOAD_TEST_PROVIDER_ID,
    id: "thirty-minute-stream",
    label: "Thirty minute stream",
    description: "Long-running realistic stream for extended scroll-anchor debugging.",
    metadata: {
      durationMs: 30 * 60 * 1000,
      intervalMs: 50,
    },
  },
  {
    provider: MOCK_LOAD_TEST_PROVIDER_ID,
    id: "legacy-five-minute-stream",
    label: "Legacy five minute stream",
    isSelectable: false,
    thinkingOptions: [
      { id: "low", label: "Low", isDefault: true },
      { id: "medium", label: "Medium" },
      { id: "high", label: "High" },
    ],
    defaultThinkingOptionId: "low",
    metadata: {
      durationMs: MOCK_LOAD_TEST_DURATION_MS,
      intervalMs: MOCK_LOAD_TEST_INTERVAL_MS,
    },
  },
  {
    provider: MOCK_LOAD_TEST_PROVIDER_ID,
    id: "one-minute-stream",
    label: "One minute stream",
    description: "Shorter realistic stream for quick manual checks.",
    metadata: {
      durationMs: 60_000,
      intervalMs: 40,
    },
  },
  {
    provider: MOCK_LOAD_TEST_PROVIDER_ID,
    id: "bursty-stream",
    label: "Bursty stream",
    description:
      "Emits tokens in uneven bursts separated by idle gaps, reproducing the lumpy arrival pattern real models produce. Use this to measure streaming smoothness.",
    metadata: {
      durationMs: 60_000,
      intervalMs: 0,
      burstMinTokens: 1,
      burstMaxTokens: 40,
      burstGapMs: 90,
    },
  },
  {
    provider: MOCK_LOAD_TEST_PROVIDER_ID,
    id: "ten-second-stream",
    label: "Ten second stream",
    description: "Fast realistic stream for tests and smoke checks.",
    thinkingOptions: [
      { id: "low", label: "Low", isDefault: true },
      { id: "medium", label: "Medium" },
      { id: "high", label: "High" },
    ],
    defaultThinkingOptionId: "low",
    metadata: {
      durationMs: 10_000,
      intervalMs: 5,
    },
  },
  {
    provider: MOCK_LOAD_TEST_PROVIDER_ID,
    id: "max-only-thinking-stream",
    label: "Max-only thinking stream",
    description: "Fast realistic stream with one supported thinking level.",
    thinkingOptions: [{ id: "max", label: "Max", isDefault: true }],
    defaultThinkingOptionId: "max",
    metadata: {
      durationMs: 10_000,
      intervalMs: 5,
    },
  },
  {
    provider: MOCK_LOAD_TEST_PROVIDER_ID,
    id: "e2e-fast-stream",
    label: "E2E fast stream",
    description: "Short deterministic stream for browser tests.",
    isSelectable: false,
    metadata: {
      durationMs: 2_000,
      intervalMs: 20,
    },
  },
];

/**
 * Bursty emission: instead of one token per interval, emit a run of tokens
 * back-to-back and then idle. Real models arrive this way, and it is the arrival
 * pattern the client's paced reveal exists to smooth out. Burst sizes come from a
 * seeded generator so a run is reproducible.
 */
interface BurstProfile {
  minTokens: number;
  maxTokens: number;
  gapMs: number;
}

function nextBurstSize(profile: BurstProfile, sequence: number): number {
  // Deterministic hash of the burst index; no Math.random so runs are repeatable.
  let hash = (sequence + 1) * 2654435761;
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 2246822519);
  hash ^= hash >>> 13;
  const span = profile.maxTokens - profile.minTokens + 1;
  return profile.minTokens + ((hash >>> 0) % span);
}

interface ActiveTurn {
  turnId: string;
  assistantMessageId: string;
  prompt: AgentPromptInput;
  startedAt: number;
  cycle: number;
  durationMs: number;
  intervalMs: number;
  timer: ReturnType<typeof setTimeout> | null;
  resolve: (result: AgentRunResult) => void;
  completed: Promise<AgentRunResult>;
  queue: CycleEvent[];
  emittedTokens: number;
  turnStarted: boolean;
  burst: BurstProfile | null;
  burstIndex: number;
}

type CycleEvent =
  | { kind: "assistant_token"; text: string }
  | { kind: "reasoning_token"; text: string }
  | { kind: "tool_running"; callId: string; name: string; detail: ToolCallDetail }
  | { kind: "tool_completed"; callId: string; name: string; detail: ToolCallDetail }
  | { kind: "usage" };

interface LargeAgentStreamPayloadRequest {
  bytes: number;
  kind: "diff" | "file" | "image";
}

interface AgentStreamStressRequest {
  tools: boolean;
  count: number;
  coalesced: boolean;
  /** Rows shaped like a real long chat: markdown, code, shell output, file reads, subagents. */
  mixed: boolean;
}

type SteeringReplayShape = "claude" | "codex";

interface MockQuestionOption {
  label: string;
  description?: string;
  preview?: string;
}

interface MockQuestionPromptQuestion {
  question: string;
  header: string;
  options: MockQuestionOption[];
  multiSelect: boolean;
  allowOther?: boolean;
  allowEmpty?: boolean;
  placeholder?: string;
  dismissLabel?: string;
}

interface MockQuestionPromptRequest {
  questions: MockQuestionPromptQuestion[];
}

function shouldEmitPlanApprovalPrompt(prompt: AgentPromptInput): boolean {
  return /emit\s+(?:a\s+)?synthetic\s+plan\s+approval/i.test(promptToText(prompt));
}

/** Error text of a requested synthetic failure, or null. Usage-limit and network shapes test failover. */
function requestedTurnFailure(prompt: AgentPromptInput): string | null {
  const text = promptToText(prompt);
  if (/emit\s+(?:a\s+)?synthetic\s+usage\s+limit\s+failure/i.test(text)) {
    return "You've hit your usage limit. Upgrade to Pro or try again at 9:00 PM.";
  }
  if (/emit\s+(?:a\s+)?synthetic\s+network\s+failure/i.test(text)) {
    return "fetch failed: ECONNRESET";
  }
  if (/emit\s+(?:a\s+)?synthetic\s+turn\s+failure/i.test(text)) {
    return "Requested mock provider failure";
  }
  return null;
}

interface BackgroundWakeRequest {
  /** How long each background task runs before it ends and wakes the agent. */
  wakeDelayMs: number;
  /** How long the agent's autonomous reply to each wake takes. */
  replyMs: number;
  /** How many wakes, each an autonomous turn, follow the turn that started the work. */
  chain: number;
  /** How many background tasks the turn starts; each wake ends one, the first one failed. */
  tasks: number;
}

/**
 * A requested background wake, or null. The turn starts background tasks and ends; each task then
 * ends and the agent answers in an autonomous turn, the way Claude reacts to background task
 * notifications. A chain keeps one task running between wakes until the last wake.
 */
function parseBackgroundWake(prompt: AgentPromptInput): BackgroundWakeRequest | null {
  const text = promptToText(prompt);
  const match =
    /emit\s+(?:a\s+)?synthetic\s+background\s+wake(?:\s+after\s+(\d+)\s*ms)?(?:\s+reply\s+after\s+(\d+)\s*ms)?/i.exec(
      text,
    );
  if (!match) return null;
  const limit = 10 * 60 * 1000;
  const chain = /\bchain\s+(\d+)\b/i.exec(text)?.[1];
  const tasks = /\btasks\s+(\d+)\b/i.exec(text)?.[1];
  return {
    wakeDelayMs: Math.min(Number(match[1] ?? 3_000), limit),
    replyMs: Math.min(Number(match[2] ?? 6_000), limit),
    chain: Math.min(Math.max(Number(chain ?? 1), 1), 50),
    tasks: Math.min(Math.max(Number(tasks ?? 1), 1), 10),
  };
}

/**
 * `run shell: <command>` lines (dev-only mock provider): the turn runs each command with `sh -c`
 * in the agent's folder and reports it as a finished shell tool call, so features that read an
 * agent's own shell commands (background work, Worktrees "Created by") can be driven end to end.
 */
function parseMockShellCommands(prompt: AgentPromptInput): string[] {
  const commands: string[] = [];
  for (const line of promptToText(prompt).split("\n")) {
    const match = /^\s*run shell:\s*(.+)$/i.exec(line);
    if (match?.[1]?.trim()) commands.push(match[1].trim());
  }
  return commands;
}

const MOCK_SHELL_TIMEOUT_MS = 60_000;

function runMockShell(
  command: string,
  cwd: string,
  launchEnv: Readonly<Record<string, string>>,
): Promise<{ output: string; exitCode: number | null }> {
  return new Promise((resolvePromise) => {
    execFile(
      "sh",
      ["-c", command],
      // Like a real provider's shell tool, the command inherits the agent's launch env
      // (JAGENTDESK_AGENT_ID…), so detached processes it starts can be traced back (ADR-0073 §6).
      {
        cwd,
        env: { ...process.env, ...launchEnv },
        timeout: MOCK_SHELL_TIMEOUT_MS,
        maxBuffer: 1024 * 1024,
      },
      (error, stdout, stderr) => {
        let exitCode: number | null = 0;
        if (error) exitCode = typeof error.code === "number" ? error.code : null;
        resolvePromise({ output: `${stdout}${stderr}`, exitCode });
      },
    );
  });
}
/** Whose subagent tool the mock imitates: Claude's `Agent` or OpenCode v2's `subagent`. */
type SyntheticSubagentShape = "claude" | "opencode";

interface SyntheticSubagentsRequest {
  shape: SyntheticSubagentShape;
  /** How many children run in parallel; the last one fails. */
  count: number;
  /** How long the children run before they report; they report no sooner than their thinking ends. */
  finishAfterMs: number;
  /** Also start one background task beside the children. */
  background: boolean;
  /** Each child streams this reasoning before it reports. */
  thinking: SyntheticThinking | null;
}

/** This many reasoning tokens, evenly over `durationMs`. */
interface SyntheticThinking {
  tokens: number;
  durationMs: number;
}

const MAX_SYNTHETIC_SUBAGENTS = 50;
const MAX_SYNTHETIC_REASONING_TOKENS = 20_000;
const MAX_SYNTHETIC_RUN_MS = 10 * 60 * 1000;

/**
 * `emit synthetic subagents [opencode|claude] [count N] [thinking N tokens over N ms]
 * [finish after N ms] [with background work]`: the turn launches the children (three by default)
 * in parallel and ends; each may stream reasoning, and after the delay all but the last finish.
 */
function parseSyntheticSubagents(prompt: AgentPromptInput): SyntheticSubagentsRequest | null {
  const text = promptToText(prompt);
  const match = /emit\s+synthetic\s+subagents(?:\s+(opencode|claude))?/i.exec(text);
  if (!match) return null;
  const finishAfter = /finish\s+after\s+(\d+)\s*ms/i.exec(text)?.[1];
  const count = /\bcount\s+(\d+)/i.exec(text)?.[1];
  return {
    shape: match[1]?.toLowerCase() === "opencode" ? "opencode" : "claude",
    count: Math.max(
      1,
      Math.min(Number(count ?? SYNTHETIC_SUBAGENTS.length), MAX_SYNTHETIC_SUBAGENTS),
    ),
    finishAfterMs: Math.min(Number(finishAfter ?? 3_000), MAX_SYNTHETIC_RUN_MS),
    background: /with\s+background\s+work/i.test(text),
    thinking: syntheticThinking(/thinking\s+(\d+)\s+tokens\s+over\s+(\d+)\s*ms/i.exec(text)),
  };
}

function syntheticThinking(match: RegExpExecArray | null): SyntheticThinking | null {
  if (!match) return null;
  return {
    tokens: Math.max(1, Math.min(Number(match[1]), MAX_SYNTHETIC_REASONING_TOKENS)),
    durationMs: Math.min(Number(match[2]), MAX_SYNTHETIC_RUN_MS),
  };
}

/** `think N tokens over N ms`: the agent itself streams one thought, then answers. */
function parseThinkingTurn(prompt: AgentPromptInput): SyntheticThinking | null {
  return syntheticThinking(
    /^think\s+(\d+)\s+tokens\s+over\s+(\d+)\s*ms/i.exec(promptToText(prompt)),
  );
}

const SYNTHETIC_SUBAGENTS = [
  { key: "recon", description: "Recon the reference app", prompt: "Look at the reference app" },
  { key: "design", description: "Design the UI", prompt: "Design the catalog and player" },
  { key: "builder", description: "Build the video platform", prompt: "Build the MVP" },
] as const;

function syntheticSubagent(index: number): { key: string; description: string; prompt: string } {
  return (
    SYNTHETIC_SUBAGENTS[index] ?? {
      key: `child-${index + 1}`,
      description: `Synthetic child ${index + 1}`,
      prompt: `Work on part ${index + 1}`,
    }
  );
}

function syntheticReasoningToken(index: number): string {
  return index === 0 ? "w0" : ` w${index}`;
}

/** The whole thought streamed as `tokens` reasoning chunks. */
export function syntheticReasoningText(tokens: number): string {
  return Array.from({ length: tokens }, (_, index) => syntheticReasoningToken(index)).join("");
}

/** The reasoning tick: often enough to look like a stream, never faster than every 10 ms. */
const SYNTHETIC_REASONING_TICK_MS = 10;

const SYNTHETIC_SUBAGENT_FAILURE = "401 Invalid credential: the model provider rejected the key";

function parseSteeringReplayShape(prompt: AgentPromptInput): SteeringReplayShape | null {
  const match = /replay a (claude|codex)-shaped foreground shell tool call/i.exec(
    promptToText(prompt),
  );
  return match?.[1] === "claude" || match?.[1] === "codex" ? match[1] : null;
}

const MAX_HELD_TOOL_CALL_MS = 30 * 60 * 1000;

// A turn whose only activity is one running tool call. Nothing streams while it holds, so a
// client shows its running indicators over an otherwise idle conversation.
function parseHeldToolCallMs(prompt: AgentPromptInput): number | null {
  const match = /hold a running shell tool call for (\d+)ms/i.exec(promptToText(prompt));
  if (!match) {
    return null;
  }
  const holdMs = Number(match[1]);
  return Number.isSafeInteger(holdMs) ? Math.min(holdMs, MAX_HELD_TOOL_CALL_MS) : null;
}

function parseSettledAssistantImageMarkdown(prompt: AgentPromptInput): string | null {
  const match = /^emit settled assistant image markdown:\s*(!\[[^\]\r\n]*\]\(.+\))\s*$/i.exec(
    promptToText(prompt),
  );
  return match?.[1] ?? null;
}

const ROLLOUT_FLAG_PREVIEW = [
  "Ship it dark behind the new-surface flag, then turn it on for internal users before everyone else.",
  "",
  'if (flags.enabled("new-surface")) {',
  "  render(<NewSurface />);",
  "}",
  ...Array.from({ length: 40 }, (_, i) => `// rollout step ${i + 1}`),
  "// LAST PREVIEW LINE",
].join("\n");

function parseMockQuestionPrompt(prompt: AgentPromptInput): MockQuestionPromptRequest | null {
  const text = promptToText(prompt);
  if (!/emit\s+(?:a\s+)?synthetic\s+questions?/i.test(text)) {
    return null;
  }

  if (/with\s+links/i.test(text)) {
    return {
      questions: [
        {
          question:
            "Sign in at https://example.com/login, then follow [the setup guide](https://example.com/setup). Done?",
          header: "signIn",
          options: [
            {
              label: "Done",
              description: "Logs are at https://example.com/logs if sign-in fails.",
            },
            { label: "Not yet, see [status](https://example.com/status)" },
          ],
          multiSelect: false,
        },
        {
          question: "Which checks should run?",
          header: "checks",
          options: [
            { label: "Lint", description: "Rules: https://example.com/lint" },
            { label: "Typecheck" },
          ],
          multiSelect: true,
        },
      ],
    };
  }

  if (/free[-\s]?write|freeform|text[-\s]?only/i.test(text)) {
    return {
      questions: [
        {
          question: "What is the GitHub private repo URL to push to?",
          header: "repoUrl",
          options: [],
          multiSelect: false,
          placeholder: "git@github.com:user/repo.git",
        },
        {
          question: "What should the first commit message be?",
          header: "commitMessage",
          options: [],
          multiSelect: false,
          placeholder: "Initial commit",
        },
      ],
    };
  }

  return {
    questions: [
      {
        question: "Which surface should this apply to?",
        header: "surface",
        options: [{ label: "App" }, { label: "Desktop" }],
        multiSelect: false,
      },
      {
        question: "Which rollout should we use?",
        header: "rollout",
        options: [
          { label: "Immediately" },
          { label: "Behind feature flag", preview: ROLLOUT_FLAG_PREVIEW },
        ],
        multiSelect: false,
      },
      {
        question: "What success criteria should we use?",
        header: "success",
        options: [],
        multiSelect: false,
        placeholder: "Describe success...",
      },
    ],
  };
}

function resolveModelProfile(modelId: string | null | undefined): {
  modelId: string;
  durationMs: number;
  intervalMs: number;
  burst: BurstProfile | null;
} {
  const model = MODELS.find((entry) => entry.id === modelId) ?? MODELS[0];
  const metadata = model.metadata ?? {};
  const burstMinTokens =
    typeof metadata.burstMinTokens === "number" ? metadata.burstMinTokens : null;
  const burstMaxTokens =
    typeof metadata.burstMaxTokens === "number" ? metadata.burstMaxTokens : null;
  return {
    modelId: model.id,
    durationMs:
      typeof metadata.durationMs === "number" ? metadata.durationMs : MOCK_LOAD_TEST_DURATION_MS,
    intervalMs:
      typeof metadata.intervalMs === "number" ? metadata.intervalMs : MOCK_LOAD_TEST_INTERVAL_MS,
    burst:
      burstMinTokens !== null && burstMaxTokens !== null
        ? {
            minTokens: Math.max(1, burstMinTokens),
            maxTokens: Math.max(Math.max(1, burstMinTokens), burstMaxTokens),
            gapMs: typeof metadata.burstGapMs === "number" ? metadata.burstGapMs : 90,
          }
        : null,
  };
}

function promptToText(prompt: AgentPromptInput): string {
  if (typeof prompt === "string") {
    return prompt;
  }
  return prompt
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("\n")
    .trim();
}

function parseUserMessageDelayMs(prompt: AgentPromptInput): number {
  const match = /delay synthetic user message by (\d+)ms/i.exec(promptToText(prompt));
  const delayMs = Number(match?.[1] ?? 0);
  return Number.isSafeInteger(delayMs) ? Math.min(delayMs, 2_000) : 0;
}

function shouldWithholdUserMessageUntilInterrupt(prompt: AgentPromptInput): boolean {
  return /withhold synthetic user message until interrupted/i.test(promptToText(prompt));
}

function shouldEmitUserMessageBeforeTurnAcceptance(prompt: AgentPromptInput): boolean {
  return /emit synthetic user message before accepting turn/i.test(promptToText(prompt));
}

function parseAssistantMessagesBeforeUserMessage(prompt: AgentPromptInput): number | null {
  const match = /emit (\d+) assistant messages before synthetic user message/i.exec(
    promptToText(prompt),
  );
  const count = Number(match?.[1]);
  return Number.isSafeInteger(count) && count > 0 ? Math.min(count, 500) : null;
}

function parseLargeAgentStreamPayloadPrompt(
  prompt: AgentPromptInput,
): LargeAgentStreamPayloadRequest | null {
  const text = promptToText(prompt);
  const match =
    /emit\s+(\d+)\s+(?:byte\s+)?(?:large\s+)?(diff|file|image)\s+agent stream (?:update|payload)/i.exec(
      text,
    );
  if (!match) {
    return null;
  }
  const bytes = Number(match[1]);
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return null;
  }
  const kindValue = match[2]?.toLowerCase();
  if (kindValue !== "diff" && kindValue !== "file" && kindValue !== "image") {
    return null;
  }
  return {
    bytes: Math.min(bytes, 1_000_000),
    kind: kindValue,
  };
}

/**
 * A reply whose code blocks close in two arrivals: one backtick, a pause, then
 * the other two. Providers and the daemon's coalescing window can end a delta
 * anywhere, so this is the deterministic version of a closing fence that is
 * still being typed when a frame paints.
 */
const SPLIT_CLOSING_FENCE_PAUSE_MS = 800;
const SPLIT_CLOSING_FENCE_CHUNKS: ReadonlyArray<{ text: string; pauseMs?: number }> = [
  { text: "Here is the first snippet:\n\n```ts\nconst answer = 42;\nconsole.log(answer);\n" },
  { text: "`", pauseMs: SPLIT_CLOSING_FENCE_PAUSE_MS },
  { text: "``\n\nAnd a second one:\n\n```sh\necho done\n" },
  { text: "`", pauseMs: SPLIT_CLOSING_FENCE_PAUSE_MS },
  { text: "``\n\nBoth blocks are closed." },
];

function isSplitClosingFencePrompt(prompt: AgentPromptInput): boolean {
  return /stream a code block with a split closing fence/i.test(promptToText(prompt));
}

function parseAgentStreamStressPrompt(prompt: AgentPromptInput): AgentStreamStressRequest | null {
  const text = promptToText(prompt);
  const match = /emit\s+(\d+)\s+(coalesced\s+|tool\s+|mixed\s+)?agent stream updates/i.exec(text);
  if (!match) {
    return null;
  }
  const count = Number(match[1]);
  if (!Number.isFinite(count) || count <= 0) {
    return null;
  }
  return {
    count: Math.min(count, 5_000),
    coalesced: match[2]?.trim() === "coalesced",
    tools: match[2]?.trim() === "tool",
    mixed: match[2]?.trim() === "mixed",
  };
}

const MIXED_CODE_LINES = Array.from(
  { length: 28 },
  (_unused, line) =>
    `  const value${line} = items.filter((item) => item.weight > ${line}).map((item) => item.id);`,
).join("\n");

const MIXED_SHELL_OUTPUT = Array.from(
  { length: 40 },
  (_unused, line) =>
    `src/module-${line}.ts:${line + 12}:4 - checked ${line * 7} symbols, 0 problems`,
).join("\n");

/** One row of a mixed stress turn; the shape cycles so every row kind appears throughout. */
function buildMixedStressItem(turnId: string, index: number): AgentTimelineItem {
  const callId = `${turnId}:mixed:${index}`;
  switch (index % 5) {
    case 0:
      return {
        type: "assistant_message",
        messageId: callId,
        text: [
          `## Step ${index}: review the module`,
          "",
          `The loader reads **${index % 97} entries** and keeps a cache keyed by path. Each entry is`,
          "checked against the schema before it is used, and a failed entry is reported once.",
          "",
          "- Parse the file and collect the exported names",
          "- Compare them with the previous run",
          `- Report the ${index % 13} changed names in a table`,
          "",
          "| Name | Before | After |",
          "| --- | --- | --- |",
          `| entry-${index} | ${index % 7} | ${index % 11} |`,
          "",
          "```ts",
          `export function step${index}(items: Array<{ id: string; weight: number }>) {`,
          MIXED_CODE_LINES,
          "  return items.length;",
          "}",
          "```",
        ].join("\n"),
      };
    case 1:
      return {
        type: "tool_call",
        callId,
        name: "Bash",
        status: "completed",
        error: null,
        detail: {
          type: "shell",
          command: `npm run check -- --step ${index}`,
          output: MIXED_SHELL_OUTPUT,
          exitCode: 0,
        },
      };
    case 2:
      return {
        type: "reasoning",
        text: `Thinking about step ${index}: the cache key must include the path.`,
      };
    case 3:
      return {
        type: "tool_call",
        callId,
        name: "Read",
        status: "completed",
        error: null,
        detail: {
          type: "read",
          filePath: `src/module-${index % 50}.ts`,
          content: MIXED_CODE_LINES,
        },
      };
    default:
      if (index % 50 !== 4) {
        return {
          type: "tool_call",
          callId,
          name: "Edit",
          status: "completed",
          error: null,
          detail: {
            type: "edit",
            filePath: `src/module-${index % 50}.ts`,
            unifiedDiff: [
              `--- a/src/module-${index % 50}.ts`,
              `+++ b/src/module-${index % 50}.ts`,
              "@@ -10,3 +10,3 @@",
              "   const cache = new Map();",
              `-  const limit = ${index};`,
              `+  const limit = ${index + 1};`,
              "   return cache;",
            ].join("\n"),
          },
        };
      }
      return {
        type: "tool_call",
        callId,
        name: "Task",
        status: "completed",
        error: null,
        detail: {
          type: "sub_agent",
          subAgentType: "explore",
          description: `Explore usages for step ${index}`,
          log: "",
          actions: [
            { index: 1, toolName: "Grep", summary: `step${index}` },
            { index: 2, toolName: "Read", summary: `src/module-${index % 50}.ts` },
          ],
        },
      };
  }
}

function parseStructuredBranchNamePrompt(
  prompt: AgentPromptInput,
): { title: string; branch: string } | null {
  const text = promptToText(prompt);
  const hasBranchNamePrompt =
    text.includes("Generate a title and a git branch name for a coding agent") &&
    (text.includes("Return JSON only with fields 'title' and 'branch'.") ||
      text.includes('"title"') ||
      text.includes('"branch"'));
  if (
    !hasBranchNamePrompt &&
    !(
      text.includes("You must respond with JSON only that matches this JSON Schema") &&
      text.includes('"title"') &&
      text.includes('"branch"')
    )
  ) {
    return null;
  }

  const seed =
    text.match(/<user-prompt>\n([\s\S]*?)\n<\/user-prompt>/)?.[1]?.trim() ??
    text.match(/<attachments>\n([\s\S]*?)\n<\/attachments>/)?.[1]?.trim() ??
    "";
  const firstLine =
    seed
      .split("\n")
      .find((line) => line.trim().length > 0)
      ?.trim() ?? "Mock task";
  const title = firstLine
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/\s+/g, " ")
    .slice(0, 80)
    .trim();
  const branch =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 100) || "mock-task";

  return { title: title || "Mock task", branch };
}

function buildRepeatedPayload(bytes: number, prefix: string): string {
  const line = `${prefix} ${"x".repeat(96)}\n`;
  let output = "";
  while (output.length < bytes) {
    output += line;
  }
  return output.slice(0, bytes);
}

function tokenize(text: string): string[] {
  const tokens: string[] = [];
  const regex = /(\s*)(\S+)|(\s+)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const [, leadingWs, word, lonelyWs] = match;
    if (lonelyWs !== undefined) {
      tokens.push(lonelyWs);
      continue;
    }
    const ws = leadingWs ?? "";
    const w = word ?? "";
    if (w.length <= 5) {
      tokens.push(ws + w);
      continue;
    }
    tokens.push(ws + w.slice(0, 4));
    for (let i = 4; i < w.length; i += 4) {
      tokens.push(w.slice(i, i + 4));
    }
  }
  return tokens;
}

function buildIntroParagraph(cycle: number): string {
  return [
    `## Cycle ${cycle}`,
    "",
    "I'll take a look at the scroll anchor behavior you described. Let me start by walking through how the conversation list currently handles streaming updates and where the auto-scroll logic actually lives. My instinct is that the anchor is supposed to pin to the bottom only when the user is already there, but I want to confirm that against the code rather than guess. This kind of behavior is usually a thin layout effect over a ref, and the bugs tend to come from event ordering rather than the math itself, so the first useful step is to read the relevant files.",
  ].join("\n");
}

function buildReasoningText(): string {
  return "Need to find the scroll container, the layout effect that watches for new messages, and any gesture handler that might fight with programmatic scrolling. Probably a ref on the FlatList plus a near-bottom threshold.";
}

function buildMidParagraph(): string {
  return [
    "Now I have a clearer picture. The auto-scroll uses a ref on the FlatList and tracks whether the user has scrolled away from the bottom by comparing the offset against the content size. There are a few subtle issues worth flagging before we change anything:",
    "",
    "- The threshold for 'near the bottom' is hardcoded at 80px, which feels too tight on dense content where headers and tool calls take up a lot of vertical space.",
    "- We rely on `onContentSizeChange` to detect new content, but that fires after layout, not as the streaming delta arrives, so we end up scrolling one frame late on fast streams.",
    "- The gesture handler does not pause scroll-to-bottom while the user is actively dragging, which means a drag in progress can be visually overridden mid-frame.",
    "- Coalescing happens upstream, so the FlatList sees fewer updates than the wire — but each batch can still cause a relayout.",
    "",
    "Let me make a small adjustment to the threshold and add a flag for active gestures, then run a quick command to confirm the order of events when streaming is fast.",
  ].join("\n");
}

function buildClosingParagraph(): string {
  return "The change should keep scroll-to-bottom working when the user is at the bottom while not yanking the viewport when they are reading earlier messages. The bash output confirms the `userIsAtBottom` flag flips correctly during a simulated streaming burst, and the gesture flag suppresses scroll while a drag is active. If you want, I can follow up with a regression test that drives the FlatList with synthetic deltas at high frequency to lock in the behavior. For now, I'll stop here so you can take a look.";
}

function buildEditDiff(filePath: string): string {
  return [
    `diff --git a/${filePath} b/${filePath}`,
    `--- a/${filePath}`,
    `+++ b/${filePath}`,
    "@@ -42,7 +42,9 @@",
    "   const ref = useRef<FlatList>(null);",
    "   const [userIsAtBottom, setUserIsAtBottom] = useState(true);",
    "-  const NEAR_BOTTOM_PX = 80;",
    "+  const NEAR_BOTTOM_PX = 160;",
    "+  const isDraggingRef = useRef(false);",
    "",
    "-  if (userIsAtBottom) ref.current?.scrollToEnd({ animated: true });",
    "+  if (userIsAtBottom && !isDraggingRef.current) {",
    "+    ref.current?.scrollToEnd({ animated: true });",
    "+  }",
  ].join("\n");
}

function buildCycleQueue(turnId: string, cycle: number): CycleEvent[] {
  const queue: CycleEvent[] = [];

  for (const tok of tokenize(buildIntroParagraph(cycle))) {
    queue.push({ kind: "assistant_token", text: tok });
  }

  for (const tok of tokenize(buildReasoningText())) {
    queue.push({ kind: "reasoning_token", text: tok });
  }

  const readDetail: ToolCallDetail = {
    type: "read",
    filePath: "packages/app/src/components/conversation-list.tsx",
  };
  const readId = `${turnId}:read:${cycle}`;
  queue.push({ kind: "tool_running", callId: readId, name: "read", detail: readDetail });
  queue.push({
    kind: "tool_completed",
    callId: readId,
    name: "read",
    detail: {
      ...readDetail,
      content:
        "export function ConversationList() {\n  const ref = useRef<FlatList>(null);\n  // ...\n}",
    },
  });

  const grepDetail: ToolCallDetail = {
    type: "search",
    query: "scrollToEnd",
    toolName: "grep",
    mode: "files_with_matches",
  };
  const grepId = `${turnId}:grep:${cycle}`;
  queue.push({ kind: "tool_running", callId: grepId, name: "grep", detail: grepDetail });
  queue.push({
    kind: "tool_completed",
    callId: grepId,
    name: "grep",
    detail: {
      ...grepDetail,
      filePaths: [
        "packages/app/src/components/conversation-list.tsx",
        "packages/app/src/hooks/use-scroll-anchor.ts",
      ],
      numFiles: 2,
      numMatches: 5,
    },
  });

  for (const tok of tokenize(buildMidParagraph())) {
    queue.push({ kind: "assistant_token", text: tok });
  }

  const editFile = "packages/app/src/hooks/use-scroll-anchor.ts";
  const editDetail: ToolCallDetail = {
    type: "edit",
    filePath: editFile,
    oldString: "const NEAR_BOTTOM_PX = 80;",
    newString: "const NEAR_BOTTOM_PX = 160;",
    unifiedDiff: buildEditDiff(editFile),
  };
  const editId = `${turnId}:edit:${cycle}`;
  queue.push({ kind: "tool_running", callId: editId, name: "edit", detail: editDetail });
  queue.push({ kind: "tool_completed", callId: editId, name: "edit", detail: editDetail });

  const shellDetail: ToolCallDetail = {
    type: "shell",
    command: "node scripts/simulate-stream-burst.mjs",
    cwd: "/tmp/jagentdesk-mock-load",
    output:
      "[burst] tick 1 userIsAtBottom=true\n[burst] tick 2 userIsAtBottom=true\n[burst] drag-start isDragging=true\n[burst] tick 3 suppressed\n[burst] drag-end isDragging=false\n",
    exitCode: 0,
  };
  const shellId = `${turnId}:bash:${cycle}`;
  queue.push({ kind: "tool_running", callId: shellId, name: "bash", detail: shellDetail });
  queue.push({ kind: "tool_completed", callId: shellId, name: "bash", detail: shellDetail });

  for (const tok of tokenize(buildClosingParagraph())) {
    queue.push({ kind: "assistant_token", text: tok });
  }

  queue.push({ kind: "usage" });

  return queue;
}

function buildBurstyStreamQueue(cycle: number): CycleEvent[] {
  return tokenize(
    [buildIntroParagraph(cycle), buildMidParagraph(), buildClosingParagraph()].join("\n\n"),
  ).map((text) => ({ kind: "assistant_token", text }));
}

function createToolCall(input: {
  callId: string;
  name: string;
  status: ToolCallTimelineItem["status"];
  detail: ToolCallDetail;
}): ToolCallTimelineItem {
  return {
    type: "tool_call",
    callId: input.callId,
    name: input.name,
    status: input.status,
    error: null,
    detail: input.detail,
  };
}

function syntheticSubagentDetail(
  shape: SyntheticSubagentShape,
  child: { id: string; description: string },
): ToolCallDetail {
  return {
    type: "sub_agent",
    subAgentType: shape === "opencode" ? "general" : "general-purpose",
    description: child.description,
    ...(shape === "opencode" ? { childSessionId: child.id } : {}),
    // COMPAT(subagent-log): remove after 2027-04-30.
    log: "",
    actions: [],
  };
}

export class MockLoadTestAgentClient implements AgentClient {
  readonly provider: AgentProvider = MOCK_LOAD_TEST_PROVIDER_ID;
  readonly capabilities = CAPABILITIES;
  private readonly sessionHistories = new Map<string, AgentStreamEvent[]>();

  constructor(private readonly logger?: Logger) {}

  async createSession(
    config: AgentSessionConfig,
    launchContext?: AgentLaunchContext,
  ): Promise<AgentSession> {
    const sessionId = randomUUID();
    const history: AgentStreamEvent[] = [];
    this.sessionHistories.set(sessionId, history);
    return new MockLoadTestAgentSession({
      config,
      sessionId,
      history,
      logger: this.logger,
      launchEnv: launchContext?.env,
    });
  }

  async resumeSession(
    handle: AgentPersistenceHandle,
    overrides?: Partial<AgentSessionConfig>,
    launchContext?: AgentLaunchContext,
  ): Promise<AgentSession> {
    const metadata = (handle.metadata ?? {}) as Partial<AgentSessionConfig>;
    let history = this.sessionHistories.get(handle.sessionId);
    if (!history) {
      history = [];
      this.sessionHistories.set(handle.sessionId, history);
    }
    return new MockLoadTestAgentSession({
      config: {
        cwd: metadata.cwd ?? overrides?.cwd ?? process.cwd(),
        ...metadata,
        ...overrides,
        provider: MOCK_LOAD_TEST_PROVIDER_ID,
      },
      sessionId: handle.sessionId,
      history,
      logger: this.logger,
      launchEnv: launchContext?.env,
    });
  }

  async fetchCatalog(_options: FetchCatalogOptions): Promise<ProviderCatalog> {
    return {
      models: MODELS,
      modes: getAgentProviderDefinition(MOCK_LOAD_TEST_PROVIDER_ID).modes,
    };
  }

  async listImportableSessions(): Promise<ImportableProviderSession[]> {
    return [];
  }

  async importSession(input: ImportProviderSessionInput, context: ImportProviderSessionContext) {
    return importSessionFromPersistence({
      provider: MOCK_LOAD_TEST_PROVIDER_ID,
      request: input,
      context,
      resumeSession: this.resumeSession.bind(this),
    });
  }

  async isAvailable(): Promise<boolean> {
    return true;
  }

  async getDiagnostic(): Promise<{ diagnostic: string }> {
    return {
      diagnostic: "Mock load-test provider is available in development builds.",
    };
  }
}

function getConfiguredAssistantResponses(value: unknown): string[] {
  return Array.isArray(value) && value.every((response) => typeof response === "string")
    ? [...value]
    : [];
}

export class MockLoadTestAgentSession implements AgentSession {
  readonly provider: AgentProvider = MOCK_LOAD_TEST_PROVIDER_ID;
  readonly capabilities = CAPABILITIES;
  readonly controls: AgentOptionControl[] = [];
  readonly id: string;
  private readonly usageSessionKey = randomUUID();

  private readonly listeners = new Set<(event: AgentStreamEvent) => void>();
  private readonly history: AgentStreamEvent[];
  private readonly logger?: Logger;
  /** The agent's folder; `run shell:` commands run here. */
  private readonly cwd: string;
  /** The agent's launch env; `run shell:` commands inherit it. */
  private readonly launchEnv: Readonly<Record<string, string>>;
  /** The injected JAgentDesk MCP server; `mcp-script:` lines call it. */
  private readonly mcpLaunch: MockMcpLaunch | null;
  /** The launch's system prompt; `mcp-script: show instructions` prints it. */
  private readonly launchInstructions: string;
  private activeTurn: ActiveTurn | null = null;
  private pendingPermissions = new Map<string, AgentPermissionRequest>();
  private modeId: string | null;
  private modelId: string | null;
  private readonly assistantResponse: string | null;
  private readonly assistantResponses: string[];
  private readonly streamingAssistantResponse: string | null;
  private readonly streamingAssistantIntervalMs: number;
  private readonly rewindError: string | null;
  private remainingPromptRejections: number;
  private remainingSteerFailures: number;

  constructor(options: {
    config: AgentSessionConfig;
    sessionId: string;
    history?: AgentStreamEvent[];
    logger?: Logger;
    launchEnv?: Readonly<Record<string, string>>;
  }) {
    this.id = options.sessionId;
    this.launchEnv = { ...options.launchEnv };
    this.history = options.history ?? [];
    this.logger = options.logger;
    this.cwd = options.config.cwd;
    this.mcpLaunch = mockMcpLaunch(options.config);
    this.launchInstructions = mockLaunchInstructions(options.config);
    this.modeId = options.config.modeId ?? MOCK_LOAD_TEST_MODE_ID;
    this.modelId = options.config.model ?? MOCK_LOAD_TEST_DEFAULT_MODEL_ID;
    this.assistantResponse =
      typeof options.config.providerOptions?.mockAssistantResponse === "string"
        ? options.config.providerOptions.mockAssistantResponse
        : null;
    this.assistantResponses = getConfiguredAssistantResponses(
      options.config.providerOptions?.mockAssistantResponses,
    );
    this.streamingAssistantResponse =
      typeof options.config.providerOptions?.mockStreamingAssistantResponse === "string"
        ? options.config.providerOptions.mockStreamingAssistantResponse
        : null;
    const requestedStreamingInterval =
      options.config.providerOptions?.mockStreamingAssistantIntervalMs;
    this.streamingAssistantIntervalMs =
      typeof requestedStreamingInterval === "number" &&
      Number.isFinite(requestedStreamingInterval) &&
      requestedStreamingInterval >= 1
        ? Math.min(requestedStreamingInterval, 1_000)
        : MOCK_LOAD_TEST_INTERVAL_MS;
    this.rewindError =
      typeof options.config.providerOptions?.mockRewindError === "string"
        ? options.config.providerOptions.mockRewindError
        : null;
    const requestedPromptRejections = options.config.providerOptions?.mockPromptRejections;
    this.remainingPromptRejections =
      typeof requestedPromptRejections === "number" &&
      Number.isSafeInteger(requestedPromptRejections) &&
      requestedPromptRejections > 0
        ? requestedPromptRejections
        : 0;
    this.remainingSteerFailures = getPositiveFeatureInteger(
      options.config.providerOptions?.mockSteerAmbiguousFailures,
    );
  }

  usageSession() {
    return {
      provider: this.provider,
      model: this.modelId ?? undefined,
      env: {},
      sessionKey: this.usageSessionKey,
    };
  }

  async run(prompt: AgentPromptInput, options?: AgentRunOptions): Promise<AgentRunResult> {
    const { turnId } = await this.startTurn(prompt, options);
    const turn = this.activeTurn;
    if (!turn || turn.turnId !== turnId) {
      throw new Error("Mock load-test turn did not start");
    }
    return turn.completed;
  }

  async startTurn(
    prompt: AgentPromptInput,
    options?: AgentRunOptions,
  ): Promise<{ turnId: string }> {
    if (this.activeTurn) {
      throw new Error("Mock load-test provider already has an active turn");
    }
    if (this.remainingPromptRejections > 0) {
      this.remainingPromptRejections -= 1;
      throw new Error("Requested mock prompt rejection");
    }

    const profile = resolveModelProfile(this.modelId);
    const turnId = randomUUID();
    const assistantMessageId = randomUUID();
    let resolve!: (result: AgentRunResult) => void;
    const completed = new Promise<AgentRunResult>((promiseResolve) => {
      resolve = promiseResolve;
    });
    const turn: ActiveTurn = {
      turnId,
      assistantMessageId,
      prompt,
      startedAt: Date.now(),
      cycle: 0,
      durationMs: profile.durationMs,
      intervalMs: profile.intervalMs,
      timer: null,
      resolve,
      completed,
      queue: [],
      emittedTokens: 0,
      turnStarted: false,
      burst: profile.burst,
      burstIndex: 0,
    };
    this.activeTurn = turn;
    const largePayload = parseLargeAgentStreamPayloadPrompt(prompt);
    const stress = parseAgentStreamStressPrompt(prompt);
    const splitClosingFence = isSplitClosingFencePrompt(prompt);
    const questionPrompt = parseMockQuestionPrompt(prompt);
    const structuredBranchName = parseStructuredBranchNamePrompt(prompt);
    const settledAssistantImageMarkdown = parseSettledAssistantImageMarkdown(prompt);
    const steeringReplayShape = parseSteeringReplayShape(prompt);
    const heldToolCallMs = parseHeldToolCallMs(prompt);
    const backgroundWake = parseBackgroundWake(prompt);
    const shellCommands = parseMockShellCommands(prompt);
    const mcpSteps = parseMockMcpScript(promptToText(prompt));
    const syntheticSubagents = parseSyntheticSubagents(prompt);
    const scheduleTurn = () => {
      const failure = requestedTurnFailure(prompt);
      if (failure) {
        this.scheduleFailedTurn(turn, failure);
      } else if (promptToText(prompt) === "Stream separate Thinking paragraphs.") {
        this.emitTurnStarted(turn);
        this.emitTimeline(turn.turnId, { type: "reasoning", text: "Diagnostic first paragraph." });
        turn.timer = setTimeout(() => {
          this.emitTimeline(turn.turnId, { type: "reasoning", text: "\n\n" });
          turn.timer = setTimeout(() => {
            this.emitTimeline(turn.turnId, {
              type: "reasoning",
              text: "Diagnostic second paragraph.",
            });
            turn.timer = setTimeout(() => this.emitSettledAssistantTurn(turn, "Done."), 1500);
          }, 1000);
        }, 1000);
      } else if (heldToolCallMs !== null) {
        this.scheduleHeldToolCallTurn(turn, heldToolCallMs);
      } else if (shellCommands.length > 0) {
        this.scheduleShellTurn(turn, shellCommands);
      } else if (mcpSteps.length > 0) {
        this.scheduleMcpScriptTurn(turn, mcpSteps);
      } else if (syntheticSubagents) {
        this.scheduleSyntheticSubagentsTurn(turn, syntheticSubagents);
      } else if (backgroundWake) {
        this.scheduleBackgroundWakeTurn(turn, backgroundWake);
      } else if (steeringReplayShape) {
        this.scheduleSteeringReplayTurn(turn, steeringReplayShape);
      } else if (this.streamingAssistantResponse !== null) {
        this.scheduleStreamingAssistantTurn(turn, this.streamingAssistantResponse);
      } else if (this.assistantResponses.length > 0 || this.assistantResponse !== null) {
        this.scheduleSettledAssistantTurn(
          turn,
          (this.assistantResponses.shift() ?? this.assistantResponse)!,
        );
      } else if (structuredBranchName) {
        this.scheduleSettledAssistantTurn(turn, JSON.stringify(structuredBranchName));
      } else if (settledAssistantImageMarkdown) {
        this.scheduleSettledAssistantTurn(turn, settledAssistantImageMarkdown);
      } else if (shouldEmitPlanApprovalPrompt(prompt)) {
        this.schedulePlanApprovalTurn(turn);
      } else if (questionPrompt) {
        this.scheduleQuestionPromptTurn(turn, questionPrompt);
      } else if (largePayload) {
        this.scheduleLargePayloadTurn(turn, largePayload);
      } else if (stress) {
        this.scheduleStressTurn(turn, stress);
      } else if (splitClosingFence) {
        this.scheduleSplitClosingFenceTurn(turn);
      } else {
        this.scheduleStreamTurn(turn, parseThinkingTurn(prompt));
      }
    };
    const emitUserMessage = () => {
      if (this.activeTurn?.turnId !== turnId) {
        return;
      }
      this.emitTurnStarted(turn);
      this.emit({
        type: "timeline",
        provider: this.provider,
        turnId,
        item: {
          type: "user_message",
          text: promptToText(prompt),
          messageId: randomUUID(),
          ...(options?.clientMessageId ? { clientMessageId: options.clientMessageId } : {}),
        },
      });
    };
    if (shouldEmitUserMessageBeforeTurnAcceptance(prompt)) {
      emitUserMessage();
      scheduleTurn();
      return { turnId };
    }
    if (shouldWithholdUserMessageUntilInterrupt(prompt)) {
      return { turnId };
    }
    const assistantMessagesBeforeUserMessage = parseAssistantMessagesBeforeUserMessage(prompt);
    if (assistantMessagesBeforeUserMessage !== null) {
      turn.timer = setTimeout(async () => {
        if (this.activeTurn !== turn) return;
        this.emitTurnStarted(turn);
        for (let index = 0; index < assistantMessagesBeforeUserMessage; index += 1) {
          this.emitTimeline(turnId, {
            type: "assistant_message",
            text: `Synthetic pre-echo message ${index + 1}`,
            messageId: `${turn.assistantMessageId}-${index + 1}`,
          });
          await new Promise<void>((resolvePromise) => setImmediate(resolvePromise));
          if (this.activeTurn !== turn) return;
        }
        emitUserMessage();
        await new Promise<void>((resolvePromise) => setImmediate(resolvePromise));
        if (this.activeTurn !== turn) return;
        this.finishTurnWithText(turn, "Synthetic pre-echo stream complete");
      }, 0);
      turn.timer.unref?.();
      return { turnId };
    }
    const userMessageDelayMs = parseUserMessageDelayMs(prompt);
    const userMessageTimer = setTimeout(() => {
      emitUserMessage();
      if (userMessageDelayMs > 0) scheduleTurn();
    }, userMessageDelayMs);
    userMessageTimer.unref?.();
    if (userMessageDelayMs === 0) scheduleTurn();
    return { turnId };
  }

  async listCommands(): Promise<AgentSlashCommand[]> {
    return [MOCK_LOAD_TEST_COMMAND];
  }

  tryHandleOutOfBand(
    prompt: AgentPromptInput,
  ): { run(ctx: { emit: (event: AgentStreamEvent) => void }): Promise<void> } | null {
    if (prompt !== MOCK_LOAD_TEST_HANDLED_COMMAND) return null;
    return {
      run: async ({ emit }) => {
        emit({
          type: "timeline",
          provider: this.provider,
          item: { type: "assistant_message", text: "Mock command handled" },
        });
      },
    };
  }

  subscribe(callback: (event: AgentStreamEvent) => void): () => void {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  }

  async *streamHistory(): AsyncGenerator<AgentStreamEvent> {
    for (const event of this.history) {
      yield event;
    }
  }

  async getRuntimeInfo(): Promise<AgentRuntimeInfo> {
    return {
      provider: this.provider,
      sessionId: this.id,
      model: this.modelId,
      modeId: this.modeId,
    };
  }

  async getAvailableModes(): Promise<AgentMode[]> {
    return getAgentProviderDefinition(MOCK_LOAD_TEST_PROVIDER_ID).modes;
  }

  async getCurrentMode(): Promise<string | null> {
    return this.modeId;
  }

  async setMode(modeId: string): Promise<void> {
    this.modeId = modeId;
  }

  getPendingPermissions(): AgentPermissionRequest[] {
    return Array.from(this.pendingPermissions.values());
  }

  async respondToPermission(
    requestId: string,
    response: AgentPermissionResponse,
  ): Promise<AgentPermissionResult | void> {
    const request = this.pendingPermissions.get(requestId);
    if (!request) {
      return undefined;
    }
    this.pendingPermissions.delete(requestId);

    const turn = this.activeTurn;
    this.emit({
      type: "permission_resolved",
      provider: this.provider,
      requestId,
      resolution: response,
      ...(turn ? { turnId: turn.turnId } : {}),
    });

    if (turn) {
      this.finishTurnWithText(
        turn,
        request.kind === "question"
          ? "Synthetic questions resolved"
          : "Synthetic plan approval resolved",
      );
    }
    return undefined;
  }

  describePersistence(): AgentPersistenceHandle | null {
    return {
      provider: this.provider,
      sessionId: this.id,
      metadata: {
        model: this.modelId,
        modeId: this.modeId,
      },
    };
  }

  async interrupt(): Promise<void> {
    const turn = this.activeTurn;
    if (!turn) {
      return;
    }
    this.clearTurnTimer(turn);
    this.activeTurn = null;
    const event: AgentStreamEvent = {
      type: "turn_canceled",
      provider: this.provider,
      reason: "Interrupted",
      turnId: turn.turnId,
    };
    this.emit(event);
    turn.resolve({
      sessionId: this.id,
      finalText: "",
      timeline: [],
      canceled: true,
    });
  }

  async steerActiveTurn(
    _prompt: AgentPromptInput,
    options: SteerActiveTurnOptions,
  ): Promise<SteerResult> {
    if (this.activeTurn?.turnId !== options.expectedTurnId) {
      return { status: "unavailable" };
    }
    if (this.remainingSteerFailures > 0) {
      this.remainingSteerFailures -= 1;
      throw new Error("Requested mock steer transport failure");
    }
    return { status: "accepted" };
  }

  async close(): Promise<void> {
    await this.interrupt();
    this.listeners.clear();
  }

  async revertConversation(input: { messageId: string }): Promise<void> {
    this.failConfiguredRewind();
    this.validateRewindTarget(input.messageId);
    this.keepFirstUserMessageHistory();
  }

  async revertFiles(input: { messageId: string }): Promise<void> {
    this.failConfiguredRewind();
    this.validateRewindTarget(input.messageId);
  }

  async revertBoth(input: { messageId: string }): Promise<void> {
    this.failConfiguredRewind();
    this.validateRewindTarget(input.messageId);
    this.keepFirstUserMessageHistory();
  }

  async setModel(modelId: string | null): Promise<void> {
    this.modelId = modelId ?? MOCK_LOAD_TEST_DEFAULT_MODEL_ID;
  }

  private schedule(turn: ActiveTurn, delayMs: number): void {
    turn.timer = setTimeout(() => {
      this.tick(turn);
    }, delayMs);
    turn.timer.unref?.();
  }

  private emitTurnStarted(turn: ActiveTurn): void {
    if (turn.turnStarted) {
      return;
    }
    turn.turnStarted = true;
    this.emit({
      type: "turn_started",
      provider: this.provider,
      turnId: turn.turnId,
    });
  }

  private failConfiguredRewind(): void {
    if (this.rewindError) {
      throw new Error(this.rewindError);
    }
  }

  private validateRewindTarget(messageId: string): void {
    const isKnownUserMessage = this.history.some(
      (event) =>
        event.type === "timeline" &&
        event.item.type === "user_message" &&
        event.item.messageId === messageId,
    );
    if (!isKnownUserMessage) {
      throw new Error(`Mock rewind target ${messageId} was not found in session history`);
    }
  }

  private scheduleLargePayloadTurn(
    turn: ActiveTurn,
    largePayload: LargeAgentStreamPayloadRequest,
  ): void {
    turn.timer = setTimeout(() => {
      this.emitLargePayloadTurn(turn, largePayload);
    }, 0);
    turn.timer.unref?.();
  }

  private scheduleFailedTurn(turn: ActiveTurn, error: string): void {
    turn.timer = setTimeout(() => {
      if (this.activeTurn !== turn) {
        return;
      }
      this.clearTurnTimer(turn);
      this.emitTurnStarted(turn);
      this.activeTurn = null;
      this.emit({
        type: "turn_failed",
        provider: this.provider,
        turnId: turn.turnId,
        error,
      });
      turn.resolve({
        sessionId: this.id,
        finalText: "",
        timeline: [],
        canceled: false,
      });
    }, 0);
    turn.timer.unref?.();
  }

  private scheduleMcpScriptTurn(turn: ActiveTurn, steps: MockMcpStep[]): void {
    turn.timer = setTimeout(async () => {
      if (this.activeTurn !== turn) return;
      this.clearTurnTimer(turn);
      this.emitTurnStarted(turn);
      const lines: string[] = [];
      for (const [index, step] of steps.entries()) {
        if (step.kind === "instructions") {
          lines.push(this.launchInstructions || "(no instructions)");
          continue;
        }
        if (!this.mcpLaunch) {
          lines.push("No JAgentDesk tools in this launch.");
          break;
        }
        const callId = `${turn.turnId}:mock-mcp-${index + 1}`;
        const name = step.kind === "list" ? "list_tools" : step.tool;
        const input = step.kind === "call" ? step.args : {};
        this.emitTimeline(
          turn.turnId,
          createToolCall({
            callId,
            name,
            status: "running",
            detail: { type: "unknown", input, output: null },
          }),
        );
        let output: string;
        let failed = false;
        try {
          if (step.kind === "list") output = (await listMockMcpTools(this.mcpLaunch)).join("\n");
          else {
            const result = await callMockMcpTool(this.mcpLaunch, step.tool, step.args);
            output = result.text;
            failed = result.isError;
          }
        } catch (error) {
          output = error instanceof Error ? error.message : String(error);
          failed = true;
        }
        if (this.activeTurn !== turn) return;
        this.emitTimeline(
          turn.turnId,
          createToolCall({
            callId,
            name,
            status: failed ? "failed" : "completed",
            detail: { type: "unknown", input, output },
          }),
        );
        lines.push(`${name}: ${output}`);
      }
      const text = lines.join("\n\n");
      this.emitTimeline(turn.turnId, {
        type: "assistant_message",
        text,
        messageId: turn.assistantMessageId,
      });
      this.finishTurnWithText(turn, text);
    }, 0);
    turn.timer.unref?.();
  }

  private scheduleShellTurn(turn: ActiveTurn, commands: string[]): void {
    turn.timer = setTimeout(async () => {
      if (this.activeTurn !== turn) return;
      this.clearTurnTimer(turn);
      this.emitTurnStarted(turn);
      for (const [index, command] of commands.entries()) {
        const callId = `${turn.turnId}:mock-shell-${index + 1}`;
        const detail: ToolCallDetail = { type: "shell", command, cwd: this.cwd };
        this.emitTimeline(
          turn.turnId,
          createToolCall({ callId, name: "bash", status: "running", detail }),
        );
        const result = await runMockShell(command, this.cwd, this.launchEnv);
        if (this.activeTurn !== turn) return;
        this.emitTimeline(
          turn.turnId,
          createToolCall({
            callId,
            name: "bash",
            status: result.exitCode === 0 ? "completed" : "failed",
            detail: { ...detail, output: result.output, exitCode: result.exitCode },
          }),
        );
      }
      const text = `Ran ${commands.length} shell command${commands.length === 1 ? "" : "s"}.`;
      this.emitTimeline(turn.turnId, {
        type: "assistant_message",
        text,
        messageId: turn.assistantMessageId,
      });
      this.finishTurnWithText(turn, text);
    }, 0);
    turn.timer.unref?.();
  }

  private scheduleSteeringReplayTurn(turn: ActiveTurn, shape: SteeringReplayShape): void {
    turn.timer = setTimeout(() => {
      if (this.activeTurn !== turn) return;
      this.clearTurnTimer(turn);
      this.emitTurnStarted(turn);
      if (shape === "codex") {
        this.emitTimeline(turn.turnId, {
          type: "assistant_message",
          text: "Running the foreground command.",
          messageId: turn.assistantMessageId,
        });
      }
      const callId = `${turn.turnId}:steering-replay-shell`;
      const detail: ToolCallDetail = {
        type: "shell",
        command: "sleep 5",
        cwd: "/tmp/jagentdesk-mock-load",
      };
      this.emitTimeline(
        turn.turnId,
        createToolCall({ callId, name: "bash", status: "running", detail }),
      );
      turn.timer = setTimeout(() => {
        if (this.activeTurn !== turn) return;
        this.clearTurnTimer(turn);
        this.emitTimeline(
          turn.turnId,
          createToolCall({
            callId,
            name: "bash",
            status: "completed",
            detail: { ...detail, output: "", exitCode: 0 },
          }),
        );
        this.emitTimeline(turn.turnId, {
          type: "assistant_message",
          text: "Foreground command completed after steering.",
          messageId: turn.assistantMessageId,
        });
        this.finishTurnWithText(turn, "Foreground command completed after steering.");
      }, 5_000);
      turn.timer.unref?.();
    }, 0);
    turn.timer.unref?.();
  }

  private scheduleBackgroundWakeTurn(turn: ActiveTurn, request: BackgroundWakeRequest): void {
    turn.timer = setTimeout(() => {
      if (this.activeTurn !== turn) return;
      this.clearTurnTimer(turn);
      this.emitTurnStarted(turn);
      const items = Array.from({ length: request.tasks }, (_, index) =>
        this.backgroundWakeTask(`${turn.turnId}:background-task-${index + 1}`),
      );
      this.emit({ type: "background_work", provider: this.provider, items });
      const text = "Started background work. I will report back when it ends.";
      this.emitTimeline(turn.turnId, {
        type: "assistant_message",
        text,
        messageId: turn.assistantMessageId,
      });
      this.finishTurnWithText(turn, text);
      this.scheduleBackgroundWake(request, items, 1);
    }, 0);
    turn.timer.unref?.();
  }

  private scheduleSyntheticSubagentsTurn(
    turn: ActiveTurn,
    request: SyntheticSubagentsRequest,
  ): void {
    turn.timer = setTimeout(() => {
      if (this.activeTurn !== turn) return;
      this.clearTurnTimer(turn);
      this.emitTurnStarted(turn);
      const children = Array.from({ length: request.count }, (_, index) => {
        const child = syntheticSubagent(index);
        return {
          description: child.description,
          prompt: child.prompt,
          id: `${turn.turnId}:${child.key}`,
          callId: `${turn.turnId}:call-${child.key}`,
        };
      });
      for (const child of children) {
        // Claude's Agent call runs until its child ends; OpenCode v2's subagent call returns at once.
        this.emitTimeline(turn.turnId, {
          type: "tool_call",
          callId: child.callId,
          name: request.shape === "opencode" ? "subagent" : "Agent",
          status: request.shape === "opencode" ? "completed" : "running",
          error: null,
          detail: syntheticSubagentDetail(request.shape, child),
        });
        this.emitProviderSubagent({
          type: "upsert",
          id: child.id,
          title: request.shape === "opencode" ? "general" : "general-purpose",
          description: child.description,
          status: "running",
          toolCallId: child.callId,
        });
        this.emitProviderSubagent({
          type: "timeline",
          id: child.id,
          item: { type: "user_message", text: child.prompt, messageId: `${child.id}:prompt` },
        });
      }
      if (request.background)
        this.emit({
          type: "background_work",
          provider: this.provider,
          items: [this.backgroundWakeTask(`${turn.turnId}:background-task`)],
        });
      const text = `Started ${children.length} subagents in parallel. I will report back when they finish.`;
      this.emitTimeline(turn.turnId, {
        type: "assistant_message",
        text,
        messageId: turn.assistantMessageId,
      });
      this.finishTurnWithText(turn, text);
      const startedAt = Date.now();
      const finish = () => {
        const timer = setTimeout(
          () => this.finishSyntheticSubagents(request, children),
          Math.max(0, request.finishAfterMs - (Date.now() - startedAt)),
        );
        timer.unref?.();
      };
      // The answer closes the thought, so it waits for the last reasoning token.
      if (!request.thinking) {
        finish();
        return;
      }
      // Every child streams its tokens in step.
      const emitToChildren = (token: string) => {
        const item: AgentTimelineItem = { type: "reasoning", text: token };
        for (const { id } of children) this.emitProviderSubagent({ type: "timeline", id, item });
      };
      this.streamSyntheticReasoning(request.thinking, emitToChildren, finish);
    }, 0);
    turn.timer.unref?.();
  }

  private scheduleStreamTurn(turn: ActiveTurn, thinking: SyntheticThinking | null): void {
    if (thinking) this.scheduleThinkingTurn(turn, thinking);
    else this.schedule(turn, 0);
  }

  private scheduleThinkingTurn(turn: ActiveTurn, thinking: SyntheticThinking): void {
    turn.timer = setTimeout(() => {
      if (this.activeTurn !== turn) return;
      this.clearTurnTimer(turn);
      this.emitTurnStarted(turn);
      const isActive = () => this.activeTurn === turn;
      this.streamSyntheticReasoning(
        thinking,
        (text) => {
          if (isActive()) this.emitTimeline(turn.turnId, { type: "reasoning", text });
        },
        () => {
          if (isActive()) this.emitSettledAssistantTurn(turn, "Done thinking.");
        },
      );
    }, 0);
    turn.timer.unref?.();
  }

  /** Reasoning tokens evenly over the duration. */
  private streamSyntheticReasoning(
    thinking: SyntheticThinking,
    emitToken: (text: string) => void,
    onDone: () => void,
  ): void {
    const startedAt = Date.now();
    let sent = 0;
    const tick = () => {
      const elapsed = Date.now() - startedAt;
      const due =
        thinking.durationMs <= 0
          ? thinking.tokens
          : Math.min(
              thinking.tokens,
              Math.floor((elapsed / thinking.durationMs) * thinking.tokens),
            );
      for (; sent < due; sent += 1) emitToken(syntheticReasoningToken(sent));
      if (sent >= thinking.tokens) {
        onDone();
        return;
      }
      const timer = setTimeout(tick, SYNTHETIC_REASONING_TICK_MS);
      timer.unref?.();
    };
    tick();
  }

  private finishSyntheticSubagents(
    request: SyntheticSubagentsRequest,
    children: ReadonlyArray<{ id: string; callId: string; description: string; prompt: string }>,
  ): void {
    const turnId = randomUUID();
    children.forEach((child, index) => {
      const failed = index === children.length - 1;
      this.emitProviderSubagent({
        type: "timeline",
        id: child.id,
        item: failed
          ? { type: "error", message: SYNTHETIC_SUBAGENT_FAILURE }
          : {
              type: "assistant_message",
              text: `Done: ${child.description}.`,
              messageId: `${child.id}:answer`,
            },
      });
      this.emitProviderSubagent({
        type: "upsert",
        id: child.id,
        status: failed ? "failed" : "completed",
      });
      if (request.shape !== "claude") return;
      const detail = syntheticSubagentDetail(request.shape, child);
      this.emitTimeline(
        turnId,
        failed
          ? {
              type: "tool_call",
              callId: child.callId,
              name: "Agent",
              status: "failed",
              error: SYNTHETIC_SUBAGENT_FAILURE,
              detail,
            }
          : {
              type: "tool_call",
              callId: child.callId,
              name: "Agent",
              status: "completed",
              error: null,
              detail,
            },
      );
    });
  }

  private emitProviderSubagent(event: ProviderSubagentInputEvent): void {
    this.emit({ type: "provider_subagent", provider: this.provider, event });
  }

  private backgroundWakeTask(id: string): AgentBackgroundWorkInput {
    return { id, kind: "shell", description: "Synthetic background task", command: "sleep 30" };
  }

  private scheduleBackgroundWake(
    request: BackgroundWakeRequest,
    items: AgentBackgroundWorkInput[],
    wake: number,
  ): void {
    const timer = setTimeout(
      () => this.emitBackgroundWakeTurn(request, items, wake),
      request.wakeDelayMs,
    );
    timer.unref?.();
  }

  /** One background task ends and the agent answers it in a turn nobody sent. */
  private emitBackgroundWakeTurn(
    request: BackgroundWakeRequest,
    items: AgentBackgroundWorkInput[],
    wake: number,
  ): void {
    const [ended, ...rest] = items;
    const last = wake >= request.chain;
    // The chain keeps work running between wakes; the last wake leaves none.
    const running =
      !last && rest.length === 0
        ? [this.backgroundWakeTask(`${randomUUID()}:background-task`)]
        : rest;
    if (ended) {
      this.emit({
        type: "background_work_ended",
        provider: this.provider,
        end: {
          id: ended.id,
          status: wake === 1 ? "failed" : "finished",
          exitCode: wake === 1 ? 1 : 0,
        },
      });
    }
    this.emit({ type: "background_work", provider: this.provider, items: last ? [] : running });
    if (this.activeTurn) return;
    const turnId = randomUUID();
    this.emit({ type: "turn_started", provider: this.provider, turnId });
    // The reply takes a while, like a model reading the task's output.
    const reply = setTimeout(() => {
      this.emitTimeline(turnId, {
        type: "assistant_message",
        text: `Wake ${wake}: ${wake === 1 ? "the background task failed with exit code 1" : "a background task finished"}.`,
        messageId: randomUUID(),
      });
      this.emit({ type: "turn_completed", provider: this.provider, turnId });
      if (!last) this.scheduleBackgroundWake(request, running, wake + 1);
    }, request.replyMs);
    reply.unref?.();
  }

  private scheduleHeldToolCallTurn(turn: ActiveTurn, holdMs: number): void {
    turn.timer = setTimeout(() => {
      if (this.activeTurn !== turn) return;
      this.clearTurnTimer(turn);
      this.emitTurnStarted(turn);
      const callId = `${turn.turnId}:held-shell`;
      const detail: ToolCallDetail = {
        type: "shell",
        command: `sleep ${Math.ceil(holdMs / 1000)}`,
        cwd: "/tmp/jagentdesk-mock-load",
      };
      this.emitTimeline(
        turn.turnId,
        createToolCall({ callId, name: "bash", status: "running", detail }),
      );
      turn.timer = setTimeout(() => {
        if (this.activeTurn !== turn) return;
        this.clearTurnTimer(turn);
        this.emitTimeline(
          turn.turnId,
          createToolCall({
            callId,
            name: "bash",
            status: "completed",
            detail: { ...detail, output: "", exitCode: 0 },
          }),
        );
        this.emitTimeline(turn.turnId, {
          type: "assistant_message",
          text: "Held command completed.",
          messageId: turn.assistantMessageId,
        });
        this.finishTurnWithText(turn, "Held command completed.");
      }, holdMs);
      turn.timer.unref?.();
    }, 0);
    turn.timer.unref?.();
  }

  private scheduleSplitClosingFenceTurn(turn: ActiveTurn): void {
    const chunks = [...SPLIT_CLOSING_FENCE_CHUNKS];
    const finalText = chunks.map((chunk) => chunk.text).join("");
    const emitNext = () => {
      if (this.activeTurn !== turn) {
        return;
      }
      this.clearTurnTimer(turn);
      this.emitTurnStarted(turn);
      const chunk = chunks.shift();
      if (chunk === undefined) {
        this.finishTurnWithText(turn, finalText);
        return;
      }
      turn.emittedTokens += 1;
      this.emitTimeline(turn.turnId, {
        type: "assistant_message",
        text: chunk.text,
        messageId: turn.assistantMessageId,
      });
      turn.timer = setTimeout(emitNext, chunk.pauseMs ?? this.streamingAssistantIntervalMs);
      turn.timer.unref?.();
    };
    turn.timer = setTimeout(emitNext, 0);
    turn.timer.unref?.();
  }

  private scheduleStressTurn(turn: ActiveTurn, stress: AgentStreamStressRequest): void {
    turn.timer = setTimeout(() => {
      this.emitStressTurn(turn, stress);
    }, 0);
    turn.timer.unref?.();
  }

  private schedulePlanApprovalTurn(turn: ActiveTurn): void {
    turn.timer = setTimeout(() => {
      this.emitPlanApprovalTurn(turn);
    }, 0);
    turn.timer.unref?.();
  }

  private scheduleQuestionPromptTurn(
    turn: ActiveTurn,
    questionPrompt: MockQuestionPromptRequest,
  ): void {
    turn.timer = setTimeout(() => {
      this.emitQuestionPromptTurn(turn, questionPrompt);
    }, 0);
    turn.timer.unref?.();
  }

  private scheduleSettledAssistantTurn(turn: ActiveTurn, finalText: string): void {
    turn.timer = setTimeout(() => {
      this.emitSettledAssistantTurn(turn, finalText);
    }, 0);
    turn.timer.unref?.();
  }

  private scheduleStreamingAssistantTurn(turn: ActiveTurn, finalText: string): void {
    const tokens = tokenize(finalText);
    const emitNext = () => {
      if (this.activeTurn !== turn) {
        return;
      }
      this.clearTurnTimer(turn);
      this.emitTurnStarted(turn);
      const token = tokens.shift();
      if (token === undefined) {
        this.finishTurnWithText(turn, finalText);
        return;
      }
      turn.emittedTokens += 1;
      this.emitTimeline(turn.turnId, {
        type: "assistant_message",
        text: token,
        messageId: turn.assistantMessageId,
      });
      turn.timer = setTimeout(emitNext, this.streamingAssistantIntervalMs);
      turn.timer.unref?.();
    };
    turn.timer = setTimeout(emitNext, 0);
    turn.timer.unref?.();
  }

  private emitSettledAssistantTurn(turn: ActiveTurn, finalText: string): void {
    if (this.activeTurn !== turn) {
      return;
    }

    this.clearTurnTimer(turn);
    this.emitTurnStarted(turn);

    this.emitTimeline(turn.turnId, {
      type: "assistant_message",
      text: finalText,
      messageId: turn.assistantMessageId,
    });
    this.activeTurn = null;
    this.emit({
      type: "turn_completed",
      provider: this.provider,
      turnId: turn.turnId,
    });
    turn.resolve({
      sessionId: this.id,
      finalText,
      timeline: [
        {
          type: "assistant_message",
          text: finalText,
          messageId: turn.assistantMessageId,
        },
      ],
      canceled: false,
    });
  }

  private emitPlanApprovalTurn(turn: ActiveTurn): void {
    if (this.activeTurn !== turn) {
      return;
    }

    this.clearTurnTimer(turn);
    this.emitTurnStarted(turn);

    const request: AgentPermissionRequest = {
      id: `mock-plan-${turn.turnId}`,
      provider: this.provider,
      name: "MockPlanApproval",
      kind: "plan",
      title: "Plan",
      description: "Review the proposed plan before implementation starts.",
      input: {
        // The (c), the quoted flag and the --- are load-bearing: they trip
        // three different markdown-it typographer rules, and
        // plan-card-markdown.spec.ts asserts all three render verbatim. That
        // is the only guard against the plan card's parser prop going missing.
        plan: '1. Add the (c) README note.\n2. Run --name="my repo".\n3. Verify ---buzz in the diff.',
      },
      actions: [
        {
          id: "implement",
          label: "Implement",
          behavior: "allow",
          variant: "primary",
          intent: "implement",
        },
        {
          id: "dismiss",
          label: "Dismiss",
          behavior: "deny",
          variant: "secondary",
          intent: "dismiss",
        },
      ],
      metadata: {
        source: "mock_plan_approval",
      },
    };

    this.pendingPermissions.set(request.id, request);
    this.emit({
      type: "permission_requested",
      provider: this.provider,
      request,
      turnId: turn.turnId,
    });
  }

  private emitQuestionPromptTurn(
    turn: ActiveTurn,
    questionPrompt: MockQuestionPromptRequest,
  ): void {
    if (this.activeTurn !== turn) {
      return;
    }

    this.clearTurnTimer(turn);
    this.emitTurnStarted(turn);

    const request: AgentPermissionRequest = {
      id: `mock-questions-${turn.turnId}`,
      provider: this.provider,
      name: "MockQuestions",
      kind: "question",
      title: "Questions",
      input: {
        questions: questionPrompt.questions,
      },
      metadata: {
        source: "mock_questions",
      },
    };

    this.pendingPermissions.set(request.id, request);
    this.emit({
      type: "permission_requested",
      provider: this.provider,
      request,
      turnId: turn.turnId,
    });
  }

  private emitStressTurn(turn: ActiveTurn, stress: AgentStreamStressRequest): void {
    if (this.activeTurn !== turn) {
      return;
    }

    this.clearTurnTimer(turn);
    this.emitTurnStarted(turn);

    for (let index = 0; index < stress.count; index += 1) {
      let item: AgentTimelineItem;
      if (stress.mixed) {
        item = buildMixedStressItem(turn.turnId, index);
      } else if (stress.tools) {
        item = {
          type: "tool_call",
          callId: `${turn.turnId}:stress:${index}`,
          name: "Bash",
          status: "completed",
          error: null,
          detail: { type: "shell", command: `echo stress-${index}`, output: `stress-${index}` },
        };
      } else if (stress.coalesced) {
        item = {
          type: "assistant_message",
          text: `stress-update-${index}`,
          messageId: turn.assistantMessageId,
        };
      } else {
        item = {
          type: "todo",
          items: [{ text: `stress-update-${index}`, completed: index % 2 === 0 }],
        };
      }
      this.emitTimeline(turn.turnId, item);
    }

    if (stress.tools)
      this.emitTimeline(turn.turnId, {
        type: "assistant_message",
        text: `Completed ${stress.count} commands`,
        messageId: turn.assistantMessageId,
      });
    this.activeTurn = null;
    const usage = {
      inputTokens: 1,
      outputTokens: stress.count,
      contextWindowUsedTokens: stress.count,
      contextWindowMaxTokens: 128_000,
    };
    this.emit({
      type: "turn_completed",
      provider: this.provider,
      turnId: turn.turnId,
      usage,
    });
    turn.resolve({
      sessionId: this.id,
      finalText: "Synthetic agent stream stress complete",
      usage,
      timeline: [],
      canceled: false,
    });
  }

  private emitLargePayloadTurn(
    turn: ActiveTurn,
    largePayload: LargeAgentStreamPayloadRequest,
  ): void {
    if (this.activeTurn !== turn) {
      return;
    }

    this.clearTurnTimer(turn);
    this.emitTurnStarted(turn);

    const payload = buildRepeatedPayload(largePayload.bytes, largePayload.kind);
    if (largePayload.kind === "diff") {
      this.emitTimeline(
        turn.turnId,
        createToolCall({
          callId: `${turn.turnId}:edit:large`,
          name: "edit",
          status: "completed",
          detail: {
            type: "edit",
            filePath: "src/large-diff.ts",
            unifiedDiff: `diff --git a/src/large-diff.ts b/src/large-diff.ts\n${payload}`,
          },
        }),
      );
    } else if (largePayload.kind === "file") {
      this.emitTimeline(
        turn.turnId,
        createToolCall({
          callId: `${turn.turnId}:read:large`,
          name: "read",
          status: "completed",
          detail: {
            type: "read",
            filePath: "src/large-file.txt",
            content: payload,
          },
        }),
      );
    } else {
      const imageBytes = Buffer.from(ONE_PIXEL_PNG_BASE64, "base64");
      const imagePayload = Buffer.concat([
        imageBytes,
        Buffer.alloc(Math.max(0, largePayload.bytes - imageBytes.length)),
      ]).toString("base64");
      this.emitTimeline(turn.turnId, {
        type: "assistant_message",
        text: `![Synthetic image](data:image/png;base64,${imagePayload})`,
        messageId: turn.assistantMessageId,
      });
    }

    this.activeTurn = null;
    const usage = {
      inputTokens: 1,
      outputTokens: largePayload.bytes,
      contextWindowUsedTokens: largePayload.bytes,
      contextWindowMaxTokens: 128_000,
    };
    this.emit({
      type: "turn_completed",
      provider: this.provider,
      turnId: turn.turnId,
      usage,
    });
    turn.resolve({
      sessionId: this.id,
      finalText: "Synthetic large payload complete",
      usage,
      timeline: [],
      canceled: false,
    });
  }

  private tick(turn: ActiveTurn): void {
    if (this.activeTurn !== turn) {
      return;
    }

    this.clearTurnTimer(turn);
    this.emitTurnStarted(turn);

    const elapsedMs = Date.now() - turn.startedAt;
    if (elapsedMs >= turn.durationMs) {
      this.finishTurn(turn);
      return;
    }

    const eventsThisTick = turn.burst ? nextBurstSize(turn.burst, turn.burstIndex) : 1;
    turn.burstIndex += 1;

    for (let emitted = 0; emitted < eventsThisTick; emitted += 1) {
      if (turn.queue.length === 0) {
        turn.cycle += 1;
        turn.queue = turn.burst
          ? buildBurstyStreamQueue(turn.cycle)
          : buildCycleQueue(turn.turnId, turn.cycle);
      }
      const event = turn.queue.shift();
      if (!event) {
        break;
      }
      this.dispatchCycleEvent(turn, event);
    }

    this.schedule(turn, turn.burst ? turn.burst.gapMs : turn.intervalMs);
  }

  private dispatchCycleEvent(turn: ActiveTurn, event: CycleEvent): void {
    switch (event.kind) {
      case "assistant_token": {
        turn.emittedTokens += 1;
        this.emitTimeline(turn.turnId, {
          type: "assistant_message",
          text: event.text,
          messageId: turn.assistantMessageId,
        });
        return;
      }
      case "reasoning_token": {
        turn.emittedTokens += 1;
        this.emitTimeline(turn.turnId, {
          type: "reasoning",
          text: event.text,
        });
        return;
      }
      case "tool_running":
      case "tool_completed": {
        this.emitTimeline(
          turn.turnId,
          createToolCall({
            callId: event.callId,
            name: event.name,
            status: event.kind === "tool_running" ? "running" : "completed",
            detail: event.detail,
          }),
        );
        return;
      }
      case "usage": {
        this.emit({
          type: "usage_updated",
          provider: this.provider,
          turnId: turn.turnId,
          usage: {
            inputTokens: turn.cycle * 32,
            outputTokens: turn.emittedTokens,
            contextWindowUsedTokens: turn.emittedTokens * 2,
            contextWindowMaxTokens: 128_000,
          },
        });
        return;
      }
    }
  }

  private finishTurn(turn: ActiveTurn): void {
    this.emitTimeline(turn.turnId, {
      type: "assistant_message",
      text: "\n\n_(end of synthetic stream)_\n",
      messageId: turn.assistantMessageId,
    });
    this.finishTurnWithText(turn, "Synthetic load test complete");
  }

  private finishTurnWithText(turn: ActiveTurn, finalText: string): void {
    this.activeTurn = null;
    const usage = {
      inputTokens: turn.cycle * 32,
      outputTokens: turn.emittedTokens,
      contextWindowUsedTokens: turn.emittedTokens * 2,
      contextWindowMaxTokens: 128_000,
    };
    this.emit({
      type: "turn_completed",
      provider: this.provider,
      turnId: turn.turnId,
      usage,
    });
    turn.resolve({
      sessionId: this.id,
      finalText,
      usage,
      timeline: [],
      canceled: false,
    });
  }

  private emitTimeline(turnId: string, item: AgentTimelineItem): void {
    this.emit({
      type: "timeline",
      provider: this.provider,
      turnId,
      item,
    });
  }

  private emit(event: AgentStreamEvent): void {
    this.remember(event);
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (error) {
        this.logger?.warn({ err: error }, "Mock load-test listener failed");
      }
    }
  }

  private remember(event: AgentStreamEvent): void {
    this.history.push(event);
  }

  private keepFirstUserMessageHistory(): void {
    const nextHistory: AgentStreamEvent[] = [];
    for (const event of this.history) {
      if (event.type === "timeline" && event.item.type === "user_message") {
        nextHistory.push(event);
        break;
      }
    }
    this.history.length = 0;
    this.history.push(...nextHistory);
  }

  private clearTurnTimer(turn: ActiveTurn): void {
    if (!turn.timer) {
      return;
    }
    clearTimeout(turn.timer);
    turn.timer = null;
  }
}
