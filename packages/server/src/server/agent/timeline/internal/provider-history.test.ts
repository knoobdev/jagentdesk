import { describe, expect, it } from "vitest";
import type { AgentTimelineItem } from "../../agent-sdk-types.js";
import type { ProjectedTimelineRow } from "../../timeline-projection.js";
import type { TimelineEntry, TimelinePrompt } from "./backend.js";
import { planProviderHistory } from "./provider-history.js";

// Paseo #11915: one provider prompt can carry a bundled batch, so its split rows share the
// provider's message id while keeping their own client ids.
describe("planProviderHistory with split bundled user rows", () => {
  const bundledEntry = (id: string, text: string): TimelineEntry => ({
    providerMessageId: "provider-bundle-1",
    providerPromptText: text,
    item: { type: "user_message", text, messageId: id, clientMessageId: id },
  });
  const prompt = (messageId: string): TimelineEntry => ({
    item: { type: "user_message", text: messageId, messageId },
  });
  const reply = (text: string): TimelineEntry => ({ item: { type: "assistant_message", text } });

  function ownedRow(seq: number, item: AgentTimelineItem, providerPromptText?: string) {
    return {
      seq,
      seqStart: seq,
      seqEnd: seq,
      item,
      ...(providerPromptText ? { providerPromptText } : {}),
    } as unknown as ProjectedTimelineRow;
  }

  const rows = [
    ownedRow(
      1,
      { type: "user_message", text: "ping", messageId: "u-1", clientMessageId: "u-1" },
      "ping",
    ),
    ownedRow(
      2,
      { type: "user_message", text: "ping", messageId: "u-2", clientMessageId: "u-2" },
      "ping",
    ),
    ownedRow(3, { type: "assistant_message", text: "Bundled reply" }),
  ];
  const prompts: TimelinePrompt[] = [
    { seqStart: 1, messageId: "u-1", providerMessageId: "provider-bundle-1", submitted: true },
    { seqStart: 2, messageId: "u-2", providerMessageId: "provider-bundle-1", submitted: true },
  ];

  it("treats the bundled rows as unchanged history", () => {
    expect(
      planProviderHistory({
        rows,
        prompts,
        provider: [
          bundledEntry("u-1", "ping"),
          bundledEntry("u-2", "ping"),
          reply("Bundled reply"),
        ],
      }),
    ).toEqual({ kind: "unchanged" });
  });

  it("appends the provider's new turns after the bundled rows", () => {
    const next = [prompt("p-2"), reply("Next reply")];
    expect(
      planProviderHistory({
        rows,
        prompts,
        provider: [
          bundledEntry("u-1", "ping"),
          bundledEntry("u-2", "ping"),
          reply("Bundled reply"),
          ...next,
        ],
      }),
    ).toEqual({ kind: "append", entries: next });
  });

  it("still rejects two adjacent provider prompts with one id and one client id", () => {
    expect(
      planProviderHistory({
        rows: [],
        prompts: [],
        provider: [bundledEntry("u-1", "ping"), bundledEntry("u-1", "pong")],
      }),
    ).toEqual({ kind: "diverged", reason: "The provider history has two prompts with one id" });
  });
});
