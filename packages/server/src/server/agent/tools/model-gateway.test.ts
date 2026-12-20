import { describe, expect, it } from "vitest";
import { z } from "zod";

import { completionAsEvents, repeatedToolCall, routeChatCompletion } from "./model-gateway.js";
import type { JAgentDeskToolCatalog, JAgentDeskToolDefinition } from "./types.js";

function catalogOf(names: string[]): JAgentDeskToolCatalog {
  const tools = new Map<string, JAgentDeskToolDefinition>(
    names.map((name) => [
      name,
      {
        name,
        description: `${name} description.`,
        inputSchema: z.object({ url: z.string().optional() }),
        handler: async () => ({ content: [] }),
      },
    ]),
  );
  return { tools, getTool: (name) => tools.get(name), executeTool: async () => ({ content: [] }) };
}

const catalog = catalogOf(["browser_navigate", "browser_click", "device_list"]);
const groupTool = (name: string) => ({ type: "function", function: { name, description: "x", parameters: {} } });

/** A model server that answers each request with the next scripted tool call, and records the requests. */
function scripted(answers: Array<{ name: string; arguments: unknown } | string>) {
  const seen: Array<Record<string, any>> = [];
  const fetchImpl = (async (_url: unknown, init?: { body?: unknown }) => {
    seen.push(JSON.parse(String(init?.body)));
    const answer = answers[seen.length - 1]!;
    const message =
      typeof answer === "string"
        ? { role: "assistant", content: answer }
        : {
            role: "assistant",
            content: null,
            tool_calls: [
              { id: `c${seen.length}`, type: "function", function: { name: answer.name, arguments: JSON.stringify(answer.arguments) } },
            ],
          };
    return new Response(
      JSON.stringify({ model: "m", choices: [{ message, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 2 } }),
      { status: 200 },
    );
  }) as unknown as typeof fetch;
  return { seen, options: { upstream: "http://model/v1", fetchImpl, smallTalk: true } };
}

const request = {
  model: "m",
  messages: [{ role: "user", content: "open the page" }],
  tools: [groupTool("bash"), groupTool("mcp__jagentdesk__browser_tools"), groupTool("mcp__jagentdesk__device_tools")],
};

describe("model gateway", () => {
  it("asks for the group, then for the action, and returns one call to the group tool", async () => {
    const model = scripted([
      { name: "jagentdesk", arguments: { area: "browser" } },
      { name: "browser_navigate", arguments: { url: "http://a" } },
    ]);
    const outcome = await routeChatCompletion(request, catalog, model.options);
    expect(outcome).toMatchObject({ route: "group", group: "browser", action: "browser_navigate", stages: 2 });
    expect(model.seen[0]!.tool_choice).toBe("required");
    expect(model.seen[0]!.tools.map((tool: any) => tool.function.name)).toEqual([
      "bash",
      "jagentdesk",
      "small_talk",
    ]);
    expect(model.seen[0]!.tools[1].function.parameters.properties.area.enum).toEqual(["browser", "device"]);
    expect(model.seen[0]!.tools[1].function.description).toContain("- browser: ");
    expect(model.seen[1]!.tools.map((tool: any) => tool.function.name)).toEqual(["browser_navigate", "browser_click"]);
    const choice = (outcome.completion.choices as any[])[0];
    expect(choice.finish_reason).toBe("tool_calls");
    expect(choice.message.tool_calls[0].function).toEqual({
      name: "mcp__jagentdesk__browser_tools",
      arguments: JSON.stringify({ action: "browser_navigate", arguments: { url: "http://a" } }),
    });
    expect(outcome.completion.usage).toMatchObject({ prompt_tokens: 20, completion_tokens: 4 });
  });

  it("passes the CLI's own tool call through, and answers in text when no tool is needed", async () => {
    const native = scripted([{ name: "bash", arguments: { command: "ls" } }]);
    const viaNative = await routeChatCompletion(request, catalog, native.options);
    expect(viaNative.route).toBe("native-tool");
    expect((viaNative.completion.choices as any[])[0].message.tool_calls[0].function.name).toBe("bash");

    const reply = scripted([{ name: "finish", arguments: {} }, "Done."]);
    const afterTool = {
      ...request,
      messages: [...request.messages, { role: "assistant", content: null }, { role: "tool", content: "ok" }],
    };
    const viaReply = await routeChatCompletion(afterTool, catalog, reply.options);
    expect(reply.seen[0]!.tools.at(-1).function.name).toBe("finish");
    expect(viaReply.route).toBe("reply");
    expect(reply.seen[1]!.tools).toBeUndefined();
    expect((viaReply.completion.choices as any[])[0]).toMatchObject({
      message: { role: "assistant", content: "Done." },
      finish_reason: "stop",
    });
  });

  it("leaves a request alone when it has no group tools or sets tool_choice itself", async () => {
    const plain = scripted(["hello"]);
    const outcome = await routeChatCompletion({ ...request, tools: [groupTool("bash")] }, catalog, plain.options);
    expect(outcome.route).toBe("passthrough");
    expect(plain.seen[0]!.tool_choice).toBeUndefined();
    const chosen = scripted(["hello"]);
    await routeChatCompletion({ ...request, tool_choice: "none" }, catalog, chosen.options);
    expect(chosen.seen[0]!.tool_choice).toBe("none");
    expect(chosen.seen[0]!.tools).toHaveLength(3);
  });

  it("offers no way out after a user message unless small talk is turned on", async () => {
    const model = scripted([
      { name: "jagentdesk", arguments: { area: "device" } },
      { name: "device_list", arguments: {} },
    ]);
    await routeChatCompletion(request, catalog, { ...model.options, smallTalk: false });
    expect(model.seen[0]!.tools.map((tool: any) => tool.function.name)).toEqual(["bash", "jagentdesk"]);
  });

  it("asks again before answering without working, and works when the second answer says so", async () => {
    const model = scripted([
      { name: "small_talk", arguments: {} },
      { name: "needs_work", arguments: {} },
      { name: "jagentdesk", arguments: { area: "device" } },
      { name: "device_list", arguments: {} },
    ]);
    const outcome = await routeChatCompletion(request, catalog, model.options);
    expect(outcome).toMatchObject({ route: "group", group: "device", action: "device_list", stages: 4 });
    expect(model.seen[1]!.tools.map((tool: any) => tool.function.name)).toEqual(["needs_work", "just_talking"]);
    // The third request offers no way out.
    expect(model.seen[2]!.tools.map((tool: any) => tool.function.name)).not.toContain("small_talk");
  });

  it("starts the model's turn with the prefill on every required call", async () => {
    const model = scripted([
      { name: "jagentdesk", arguments: { area: "browser" } },
      { name: "browser_click", arguments: {} },
    ]);
    await routeChatCompletion(request, catalog, { ...model.options, forcedCallPrefill: "<tool_call>" });
    for (const sent of model.seen) {
      expect(sent.messages.at(-1)).toEqual({ role: "assistant", content: "<tool_call>" });
      expect(sent.tool_choice).toBe("required");
    }
  });

  it("takes away a tool the model has just called twice in the same way", async () => {
    const again = { role: "assistant", content: null, tool_calls: [{ function: { name: "bash", arguments: '{"command":"x"}' } }] };
    const failed = { role: "tool", content: "exit 1" };
    const looping = { ...request, messages: [...request.messages, again, failed, again, failed] };
    expect(repeatedToolCall(looping.messages)).toBe("bash");
    expect(repeatedToolCall([...request.messages, again, failed])).toBeNull();
    const model = scripted([{ name: "finish", arguments: {} }, "It cannot be started here."]);
    await routeChatCompletion(looping, catalog, model.options);
    expect(model.seen[0]!.tools.map((tool: any) => tool.function.name)).toEqual(["jagentdesk", "finish"]);
  });

  it("asks for plain words when neither a call nor text came back", async () => {
    const model = scripted(["", "I could not open it."]);
    const outcome = await routeChatCompletion(request, catalog, { ...model.options, smallTalk: false });
    expect(outcome.route).toBe("reply");
    expect(model.seen[1]!.tools).toBeUndefined();
    expect((outcome.completion.choices as any[])[0].message.content).toBe("I could not open it.");
  });

  it("streams the finished completion as events", async () => {
    const model = scripted([
      { name: "small_talk", arguments: {} },
      { name: "just_talking", arguments: {} },
      "Hi",
    ]);
    const outcome = await routeChatCompletion(request, catalog, model.options);
    const events = completionAsEvents(outcome.completion, true);
    expect(events).toHaveLength(4);
    expect(JSON.parse(events[0]!.slice(6)).choices[0].delta).toEqual({ role: "assistant", content: "Hi" });
    expect(JSON.parse(events[2]!.slice(6)).usage.prompt_tokens).toBe(30);
    expect(events[3]).toBe("data: [DONE]\n\n");
  });
});
