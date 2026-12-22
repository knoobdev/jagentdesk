import { mkdir } from "node:fs/promises";
import type { PluginServerContext } from "@jagentdesk/plugin/server";
import { checkSpec, renderReplyMarkdown, repairRequest, REPAIR_MARKER, turnReply } from "./shared/fallback";
import {
  canDeferInstructions,
  DEFERRED_INSTRUCTIONS_KEY,
  hasDeferredInstructions,
  shouldSkipSpawnedAgent,
} from "./shared/agent-scope";
import { buildFullInstructions, GENUI_MARKER } from "./shared/instructions";

import { GENUI_OFF_ENV, genuiOptedOut } from "./shared/opt-out";
import {
  appendDemoRpc,
  checkUiRpc,
  galleryAudioRpc,
  galleryDataRpc,
  galleryGetRpc,
  galleryImageRpc,
  galleryListRpc,
  loadAudioRpc,
  loadDataRpc,
  loadImageRpc,
  projectChangesRpc,
  projectCommitsRpc,
  projectEnvironmentRpc,
  projectEnvironmentsRpc,
  projectPatchesRpc,
  projectPullRequestRpc,
  projectThreadsRpc,
  renderMarkdownRpc,
  sketchFontRpc,
  uiExamplesRpc,
  webGeocodeRpc,
  webImageRpc,
  webSearchRpc,
  webTileRpc,
} from "./shared/rpc";
import { parsePullRequestTarget } from "./shared/core/project";
import { GENUI_BLOCK_KIND } from "./shared/segment";
import { genuiSettings, parseFolders } from "./shared/settings";
import {
  agentStorageDir,
  examplesReport,
  listGallery,
  loadAgentAudio,
  loadAgentFile,
  loadAgentImage,
  loadGalleryAudio,
  loadGalleryFile,
  loadGalleryImage,
  readGallerySpec,
  setExtraLoadFolders,
  sketchFontDataUrl,
} from "./server/data-source";
import {
  createProjectReader,
  readProjectChanges,
  readProjectCommits,
  readProjectEnvironment,
  readProjectEnvironments,
  readProjectPatches,
  readProjectPullRequest,
  readProjectThreads,
} from "./server/project";
import { renderUiTool } from "./server/render-tool";
import { createWebLookups } from "./server/web/lookups";

const DEFAULT_DEMO_SPEC = `$seats = 10
$plan = "Pro"
price = $plan == "Pro" ? 29 : 12
Card("Estimate", [
  Row([Choice($plan, ["Basic", "Pro"]), Slider($seats, 1, 50, label: "Seats")]),
  Metric("Total", "$" + fmt(price * $seats), note: $seats + " seats on " + $plan),
  Button("Go with " + $plan, Send("Go with " + $plan + " (" + $seats + " seats)"), variant: "primary")
])`;

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(genuiSettings);
  let webLookupsEnabled = true;

  void settings.read().then((state) => {
    if (state.status !== "ready") return;
    webLookupsEnabled = state.values.webLookups;
    setExtraLoadFolders(parseFolders(state.values.extraFolders));
  });
  const unsubscribeSettings = settings.subscribe((state) => {
    if (state.status !== "ready") return;
    webLookupsEnabled = state.values.webLookups;
    setExtraLoadFolders(parseFolders(state.values.extraFolders));
  });

  const web = createWebLookups(
    async () => {
      const current = await settings.read();
      return current.status === "ready" ? current.values.webLookups : true;
    },
    () => webLookupsEnabled,
  );

  const findImage = async (query: string) => {
    const found = await web.search(query);
    return found.ok ? found.image : null;
  };

  server.before("agent.create", async ({ request }) => {
    // Surfaces that draw replies as plain Markdown (paseo-bots chats) show ```ui blocks as raw code,
    // so their agents must not be told to write them. The agent.create payload carries only config and
    // env (no labels), so read the system prompt: paseo-bots always opens it with its persona line, and
    // any agent can opt out by putting GENUI_OFF_MARKER in its system prompt.
    const prompt = request.config.systemPrompt ?? "";
    if (genuiOptedOut(prompt)) {
      // The session_open payload has no system prompt, so flag the agent through its env for the tool check there.
      return { ...request, env: { ...request.env, [GENUI_OFF_ENV]: "1" } };
    }
    const current = await settings.read();
    if (current.status === "ready" && !current.values.autoInstructions) return;
    const existing = request.config.systemPrompt ?? "";
    if (existing.includes(GENUI_MARKER)) return;
    // The create request has no labels, so a child agent can only be told apart when its session
    // opens. Leave the instructions for that hook, but only on a host that will deliver them there;
    // on an older host keep adding them now, so no agent ever loses them.
    if (current.status === "ready" && current.values.skipSpawnedAgents && canDeferInstructions(request)) {
      const stored = (request as { metadata?: Record<string, unknown> }).metadata;
      return { ...request, metadata: { ...stored, [DEFERRED_INSTRUCTIONS_KEY]: true } } as unknown as typeof request;
    }
    const webOn = current.status === "ready" ? current.values.webLookups : true;
    const extraFolders = current.status === "ready" ? parseFolders(current.values.extraFolders) : [];
    return {
      ...request,
      config: {
        ...request.config,
        systemPrompt: [existing, buildFullInstructions(webOn, extraFolders)].filter(Boolean).join("\n\n"),
      },
    };
  });

  // Last timeline sequence seen when each agent's turn began, so a turn not started by a
  // user_message (a queued or injected prompt) does not read the previous turn's reply.
  const turnStart = new Map<string, number>();
  server.on("agent.turn_started", async (event, { jagentdesk }) => {
    const page = await jagentdesk.agents.ref(event.agent.id).timeline.refetch({ direction: "tail", limit: 1 });
    if (page.error) return;
    const last = page.entries.at(-1);
    turnStart.set(event.agent.id, last ? last.seqEnd : 0);
  });

  // A ```ui block that fails shows the user an error box. Send the errors back so the
  // agent rewrites the block; one attempt per user message, so a failed fix cannot loop.
  server.on("agent.turn_ended", async (event, { jagentdesk }) => {
    if (event.outcome.kind !== "completed" || event.agent.parentAgentId) return;
    const current = await settings.read();
    if (current.status === "ready" && (!current.values.autoInstructions || !current.values.autoRepair)) return;
    const agent = jagentdesk.agents.ref(event.agent.id);
    const page = await agent.timeline.refetch({ direction: "tail", limit: 40 });
    if (page.error) return;
    const items = page.entries.map((entry) => entry.item);
    const start = turnStart.get(event.agent.id);
    turnStart.delete(event.agent.id);
    const lastUser = items.findLastIndex((item) => item.type === "user_message");
    if (lastUser >= 0 && items[lastUser].type === "user_message" && items[lastUser].text.startsWith(REPAIR_MARKER)) return;
    const reply = turnReply(page.entries, start);
    const request = await repairRequest(reply, (req) => loadAgentFile(jagentdesk, event.agent.id, req.path, req));
    if (request !== null) await agent.send(request);
  });

  // render_ui only reads files the plugin may already read and adds UI to the chat, so it needs no prompt.
  server.on("agent.permission_requested", async ({ agent, request }, { jagentdesk }) => {
    if (!/^(mcp__paseo__|paseo\.)render_ui$/.test(request.name)) return;
    await jagentdesk.agents.ref(agent.id).respondToPermission({ requestId: request.id, response: { behavior: "allow" } });
  });

  server.before("agent.session_open", async ({ request }) => {
    const current = await settings.read();
    const { [GENUI_OFF_ENV]: optedOut, ...env } = request.env;
    const renderTool = optedOut !== "1" && (current.status !== "ready" || current.values.autoInstructions);
    const storageDir = agentStorageDir(request.agentId);
    await mkdir(storageDir, { recursive: true }).catch(() => undefined);
    return {
      ...request,
      ...(hasDeferredInstructions((request as { metadata?: Record<string, unknown> }).metadata) && renderTool &&
        !shouldSkipSpawnedAgent(true, request.labels) ? {
          appendSystemPrompt: [
            ...((request as { appendSystemPrompt?: string[] }).appendSystemPrompt ?? []),
            buildFullInstructions(
              current.status === "ready" ? current.values.webLookups : true,
              current.status === "ready" ? parseFolders(current.values.extraFolders) : [],
            ),
          ],
        } : {}),
      tools: renderTool ? [...request.tools, renderUiTool] : request.tools,
      env: {
        ...env,
        BB_THREAD_STORAGE: storageDir,
        PASEO_THREAD_STORAGE: storageDir,
      },
    };
  });

  server.handle(loadDataRpc, ({ agentId, path, raw }, { jagentdesk }) =>
    loadAgentFile(jagentdesk, agentId, path, { raw }),
  );
  server.handle(loadImageRpc, ({ agentId, path }, { jagentdesk }) =>
    loadAgentImage(jagentdesk, agentId, path),
  );
  server.handle(loadAudioRpc, ({ agentId, path }, { jagentdesk }) =>
    loadAgentAudio(jagentdesk, agentId, path),
  );

  server.handle(renderMarkdownRpc, async ({ agentId, text }, { jagentdesk }) => {
    const markdown = await renderReplyMarkdown(
      text,
      (req) => loadAgentFile(jagentdesk, agentId, req.path, req),
      findImage,
      createProjectReader(jagentdesk, agentId),
    );
    return { markdown };
  });

  server.handle(checkUiRpc, ({ agentId, spec }, { jagentdesk }) =>
    checkSpec(
      spec,
      (req) => loadAgentFile(jagentdesk, agentId, req.path, req),
      findImage,
      createProjectReader(jagentdesk, agentId),
    ),
  );

  server.handle(uiExamplesRpc, ({ components }) => examplesReport(components));

  server.handle(galleryListRpc, async () => ({ names: await listGallery() }));
  server.handle(galleryGetRpc, async ({ name }) => ({ source: await readGallerySpec(name) }));
  server.handle(galleryDataRpc, ({ path, raw }) => loadGalleryFile(path, { raw }));
  server.handle(galleryImageRpc, ({ path }) => loadGalleryImage(path));
  server.handle(galleryAudioRpc, ({ path }) => loadGalleryAudio(path));
  server.handle(sketchFontRpc, async () => ({ dataUrl: await sketchFontDataUrl() }));

  server.handle(webImageRpc, ({ url }) => web.image(url));
  server.handle(webSearchRpc, ({ query }) => web.search(query));
  server.handle(webGeocodeRpc, ({ name, near }) => web.geocode(name, near));
  server.handle(webTileRpc, ({ z, x, y }) => web.tile(z, x, y));

  server.handle(projectChangesRpc, ({ agentId, target, paths }, { jagentdesk }) =>
    readProjectChanges(jagentdesk, agentId, target, paths),
  );
  server.handle(projectPatchesRpc, ({ agentId, target, paths }, { jagentdesk }) =>
    readProjectPatches(jagentdesk, agentId, target, paths),
  );
  server.handle(projectCommitsRpc, ({ agentId }, { jagentdesk }) =>
    readProjectCommits(jagentdesk, agentId),
  );
  server.handle(projectPullRequestRpc, ({ agentId, target }, { jagentdesk }) => {
    const parsed = parsePullRequestTarget(target);
    if (!parsed.ok) return { ok: false as const, reason: "invalid" as const, message: parsed.error };
    return readProjectPullRequest(jagentdesk, agentId, parsed.value);
  });
  server.handle(projectThreadsRpc, ({ agentId, ids }, { jagentdesk }) =>
    readProjectThreads(jagentdesk, agentId, ids),
  );
  server.handle(projectEnvironmentsRpc, ({ agentId }, { jagentdesk }) =>
    readProjectEnvironments(jagentdesk, agentId, false),
  );
  server.handle(projectEnvironmentRpc, ({ agentId, environmentId }, { jagentdesk }) =>
    readProjectEnvironment(jagentdesk, agentId, environmentId),
  );

  let demoSeq = 0;
  server.handle(appendDemoRpc, async ({ agentId, component }, { jagentdesk }) => {
    let code = DEFAULT_DEMO_SPEC;
    let name = "Estimate";
    if (component && component.trim() !== "") {
      try {
        code = await readGallerySpec(component.trim());
        name = component.trim();
      } catch {
        // Fall back to default demo spec if the named gallery file doesn't exist
      }
    }
    const id = `genui-demo-${Date.now()}-${++demoSeq}`;
    await jagentdesk.agents.ref(agentId).timeline.append({
      type: "plugin",
      id,
      kind: GENUI_BLOCK_KIND,
      version: 1,
      data: {
        language: "ui",
        code,
        complete: true,
        fenceIndex: 0,
        messageId: id,
      },
    });
    return { appended: true, name };
  });

  return () => {
    unsubscribeSettings();
  };
}
