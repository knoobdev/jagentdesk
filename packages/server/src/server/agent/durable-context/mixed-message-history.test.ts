import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import pino from "pino";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AgentPromptInput, AgentTimelineItem } from "../agent-sdk-types.js";
import {
  formatAgentMessage,
  prepareAgentMessage,
  projectAgentMessages,
  type AgentPromptSource,
} from "../agent-messages/envelope.js";
import { DEFAULT_DURABLE_CONTEXT_SETTINGS } from "../memory-port.js";
import {
  collectTimelineLedgerFacts,
  type LedgerTimelineRow,
} from "../session-ledger/ledger-builder.js";
import { buildLedgerDocument, renderHandoffText } from "../session-ledger/ledger-render.js";
import { SessionLedgerStore } from "../session-ledger/ledger-store.js";
import { DurableContext } from "./durable-context.js";
import { LEDGER_NUDGE_TEXT } from "./regrounding.js";

/**
 * ADR-0081 §4 with spec 40 §2 / 42 §2: the ledger's "user's messages" are the user's own requests.
 * Messages from agents, child notices, outside services and pull requests are never listed there,
 * whether the transcript holds v1 envelopes, trailing markers or both; they open labeled turns.
 */

const logger = pino({ level: "silent" });

/** The v1 writer JAgentDesk shipped up to v0.12.8, verbatim. */
function legacyEscape(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}
function legacyFormat(id: string, source: AgentPromptSource, text: string): string {
  let attributes: string;
  let title = "";
  if (source.kind === "change-request-update") {
    attributes = `kind="change-request-update" url="${legacyEscape(source.url)}"`;
  } else if (source.kind === "external-message") {
    attributes = `kind="external-message" sender-id="${legacyEscape(source.senderId)}"`;
    title = ` source-agent-title="${legacyEscape(source.title)}"`;
  } else {
    attributes = `kind="${source.kind}" source-agent-id="${legacyEscape(source.agentId)}"`;
    if (source.title) title = ` source-agent-title="${legacyEscape(source.title)}"`;
  }
  const event = source.kind === "agent-notification" ? ` event="${source.event}"` : "";
  return `<jagentdesk-system version="1" ${attributes} message-id="${legacyEscape(id)}"${title}${event}>\n${legacyEscape(text)}\n</jagentdesk-system>`;
}

const LEAD: AgentPromptSource = { kind: "agent-message", agentId: "lead", title: "Lead" };
const CHILD_DONE: AgentPromptSource = {
  kind: "agent-notification",
  agentId: "child",
  title: "Child",
  event: "finished",
};
const SLACK: AgentPromptSource = {
  kind: "external-message",
  senderId: "slack:U1",
  title: "Slack: Alex in #ops",
};
const PR: AgentPromptSource = {
  kind: "change-request-update",
  url: "https://github.com/o/r/pull/7",
};

interface Entry {
  /** The provider prompt as recorded in history. */
  text: string;
  answer: string;
}

/**
 * A long agent: human requests, v1 messages from before the upgrade, then trailing markers after
 * it, including a Slack message and a coalesced turn.
 */
function mixedHistory(): Entry[] {
  const entries: Entry[] = [];
  for (let index = 0; index < 30; index += 1) {
    entries.push({ text: `Human request ${index}`, answer: `Done ${index}` });
    entries.push({
      text: legacyFormat(`v1-${index}`, LEAD, `Old lead note ${index} <b>`),
      answer: `Ack v1 ${index}`,
    });
  }
  entries.push({
    text: legacyFormat("v1-child", CHILD_DONE, "Agent child (Child) finished."),
    answer: "Child v1 seen",
  });
  entries.push({
    text: legacyFormat("v1-slack", SLACK, "Old slack ping"),
    answer: "Slack v1 seen",
  });
  entries.push({ text: "Human request after upgrade", answer: "Working on it" });
  entries.push({
    text: [
      formatAgentMessage({ id: "new-lead", source: LEAD, text: "New lead note <i>" }),
      formatAgentMessage({ id: "new-pr", source: PR, text: "CI is green" }),
    ].join("\n\n"),
    answer: "Batch seen",
  });
  entries.push({
    text: formatAgentMessage({
      id: "new-child",
      source: CHILD_DONE,
      text: "Agent child finished.",
    }),
    answer: "Child seen",
  });
  entries.push({
    text: formatAgentMessage({ id: "new-slack", source: SLACK, text: "Is prod up?" }),
    answer: "Prod is up",
  });
  entries.push({
    text: String(prepareAgentMessage("Latest human request", undefined, "h").prompt),
    answer: "Latest answer",
  });
  return entries;
}

/** Rows as the timeline stores them: projected when recorded. */
function projectedRows(entries: Entry[]): LedgerTimelineRow[] {
  const rows: LedgerTimelineRow[] = [];
  for (const entry of entries) {
    for (const item of projectAgentMessages({ type: "user_message", text: entry.text }))
      rows.push({ seq: rows.length + 1, timestamp: "2026-11-30T10:00:00.000Z", item });
    rows.push({ seq: rows.length + 1, item: { type: "assistant_message", text: entry.answer } });
  }
  return rows;
}

/** Rows stored before projection, holding the raw provider text. */
function rawRows(entries: Entry[]): LedgerTimelineRow[] {
  const rows: LedgerTimelineRow[] = [];
  for (const entry of entries) {
    rows.push({
      seq: rows.length + 1,
      timestamp: "2026-11-30T10:00:00.000Z",
      item: { type: "user_message", text: entry.text },
    });
    rows.push({ seq: rows.length + 1, item: { type: "assistant_message", text: entry.answer } });
  }
  return rows;
}

const RAW_SYNTAX = /<jagentdesk-(?:system|message)|&lt;b&gt;/;

describe.each([
  ["stored projected rows", projectedRows],
  ["rows holding the raw provider text", rawRows],
] as const)("a mixed v1 / marker history read from %s", (_label, toRows) => {
  let dir: string;
  let store: SessionLedgerStore;
  let rows: LedgerTimelineRow[];
  let durable: DurableContext;
  const agent = {
    id: "agent-mixed",
    provider: "claude",
    cwd: "/repo",
    sessionId: "s1",
    lastUsage: { contextWindowUsedTokens: 10_000, contextWindowMaxTokens: 200_000 },
  };

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "mixed-history-"));
    store = new SessionLedgerStore(
      async (agentId) => path.join(dir, `${agentId}.ledger.json`),
      logger,
    );
    rows = toRows(mixedHistory());
    durable = new DurableContext({
      store,
      settings: () => DEFAULT_DURABLE_CONTEXT_SETTINGS,
      memory: () => undefined,
      facts: async (_agentId, cwd) => collectTimelineLedgerFacts({ rows, cwd }),
      appendTimelineItem: async (_agentId, item: AgentTimelineItem) => {
        rows.push({ seq: rows.length + 1, item });
      },
      labelFor: (provider) => provider,
      logger,
    });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  async function compact() {
    durable.observeUsage(agent, {
      contextWindowUsedTokens: 180_000,
      contextWindowMaxTokens: 200_000,
    });
    durable.observeTimelineItem(agent, {
      type: "compaction",
      status: "completed",
      trigger: "auto",
      preTokens: 180_000,
    });
    durable.observeUsage(agent, {
      contextWindowUsedTokens: 20_000,
      contextWindowMaxTokens: 200_000,
    });
    await durable.settle(agent.id);
  }

  function text(prompt: AgentPromptInput): string {
    return typeof prompt === "string"
      ? prompt
      : prompt.map((block) => ("text" in block ? block.text : "")).join("\n");
  }

  it("lists only the user's own requests in the ledger, newest last", () => {
    const facts = collectTimelineLedgerFacts({ rows });
    expect(facts.userMessages.map((message) => message.text)).toEqual([
      ...Array.from({ length: 30 }, (_, index) => `Human request ${index}`),
      "Human request after upgrade",
      "Latest human request",
    ]);
  });

  it("re-grounds after a compaction with only the user's requests and no raw tags", async () => {
    await compact();
    const turn = await durable.prepareTurn(agent, "What next?");
    const block = text(turn!.prompt).split("</jagentdesk-where-we-are>")[0]!;
    const requests = block.slice(block.indexOf("## The user's messages (verbatim)"));
    expect(requests).toContain("Earlier requests, newest first.");
    expect(requests.indexOf("> Latest human request")).toBeGreaterThan(-1);
    expect(requests.indexOf("> Latest human request")).toBeLessThan(
      requests.indexOf("> Human request after upgrade"),
    );
    for (const notUser of ["lead note", "Agent child", "slack ping", "Is prod up?", "CI is green"])
      expect(block).not.toContain(notUser);
    expect(block).not.toMatch(RAW_SYNTAX);
    await turn!.accepted({ messageId: "m1" });
    expect(await durable.prepareTurn(agent, "Again")).toBeNull();
  });

  it("nudges once at 80 % and still recites", async () => {
    const full = {
      ...agent,
      lastUsage: { contextWindowUsedTokens: 165_000, contextWindowMaxTokens: 200_000 },
    };
    await store.update(agent.id, (ledger) => ({
      ...ledger,
      nextStep: { id: "n", text: "Merge the PR", seq: 1, at: "2026-11-30T10:00:00.000Z" },
    }));
    const peer = prepareAgentMessage("Status?", LEAD, "peer-1").prompt;
    const first = await durable.prepareTurn(full, peer);
    expect(text(first!.prompt)).toContain(LEDGER_NUDGE_TEXT);
    expect(text(first!.prompt)).toContain(
      "[JAgentDesk context, not a new request] Next: Merge the PR",
    );
    // The marked message still replays as the lead's message with the additions around it.
    expect(projectAgentMessages({ type: "user_message", text: text(first!.prompt) })).toEqual(
      projectAgentMessages({ type: "user_message", text: String(peer) }),
    );
    await first!.accepted({});
    const second = await durable.prepareTurn(full, "next");
    expect(text(second!.prompt)).not.toContain(LEDGER_NUDGE_TEXT);
  });

  it("leaves an agent's /compact at character 0", async () => {
    await compact();
    const delivered = prepareAgentMessage("/compact keep the plan", LEAD, "cmd").prompt;
    expect(String(delivered)).toMatch(/^\/compact keep the plan\n\n<jagentdesk-message /);
    expect(await durable.prepareTurn(agent, delivered)).toBeNull();
  });

  it("hands off to another provider naming each sender, with only the user's requests", () => {
    const facts = collectTimelineLedgerFacts({ rows });
    const handoff = renderHandoffText({
      document: buildLedgerDocument({
        facts,
        notes: { goal: null, decisions: [], openItems: [], nextStep: null },
        recentTurns: 6,
      }),
      mode: "handoff",
      agentId: agent.id,
      fromProvider: "claude",
      toProvider: "codex",
    });
    expect(handoff).not.toMatch(RAW_SYNTAX);
    const requests = handoff.slice(
      handoff.indexOf("## The user's messages (verbatim)"),
      handoff.indexOf("## Recent turns (verbatim)"),
    );
    expect(requests).toContain("> Latest human request");
    expect(requests).not.toMatch(/lead note|Is prod up|Agent child|CI is green/);
    const recent = handoff.slice(handoff.indexOf("## Recent turns (verbatim)"));
    expect(recent).toContain("**User:**\n\n> Human request after upgrade");
    expect(recent).toContain("**Message from Lead (agent lead):**\n\n> New lead note <i>");
    expect(recent).toContain(
      "**Pull request update:**\n\n> CI is green\n\n**Assistant:**\n\n> Batch seen",
    );
    expect(recent).toContain(
      "**Agent finished · Child (agent child):**\n\n> Agent child finished.",
    );
    expect(recent).toContain("**External message from Slack: Alex in #ops:**\n\n> Is prod up?");
    expect(recent).toContain(
      "**User:**\n\n> Latest human request\n\n**Assistant:**\n\n> Latest answer",
    );
  });

  it("names v1 senders the same way", () => {
    const facts = collectTimelineLedgerFacts({ rows });
    const turns = facts.turns.filter((turn) => turn.from);
    expect(turns.slice(0, 2)).toEqual([
      expect.objectContaining({
        from: "Message from Lead (agent lead)",
        userText: "Old lead note 0 <b>",
        answer: "Ack v1 0",
      }),
      expect.objectContaining({
        from: "Message from Lead (agent lead)",
        userText: "Old lead note 1 <b>",
      }),
    ]);
    expect(turns.find((turn) => turn.userText === "Old slack ping")?.from).toBe(
      "External message from Slack: Alex in #ops",
    );
    expect(turns.find((turn) => turn.userText === "Agent child (Child) finished.")?.from).toBe(
      "Agent finished · Child (agent child)",
    );
  });
});
