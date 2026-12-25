// The `device_*` agent tools of spec 45.3, bound to one caller agent. Coordinates are pixels of
// the agent's last `device_screenshot`; the service maps them to device pixels. Every tool takes
// `then: "screenshot" | "ui_tree"` to return the screen after the action.
import path from "node:path";
import { z } from "zod";
import type {
  JAgentDeskToolDefinition,
  JAgentDeskToolResult,
} from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { remoteTargetKeyForServer } from "../../../packages/server/src/server/plugins/builtin/host-api.js";
import { toImagePoint } from "./coords.js";
import { displaysForTools, type DisplayChoice } from "./displays.js";
import type { RemoteDevicesService } from "./service.js";
import type { DeviceActor } from "./sessions.js";
import { agentDisplayTitle, DEVICE_MESSAGES, DeviceToolError } from "./types.js";

export interface DeviceToolDeps {
  service: RemoteDevicesService;
  callerAgentId: string | null;
  callerAgentTitle(): string | null;
  /** The caller's cwd, for relative local paths of push/pull. */
  callerCwd(): string | null;
  /** The JAgentDesk permission card (ADR-0046); true when allowed. */
  requestPermission(ask: {
    name: string;
    title: string;
    description: string;
    input: Record<string, unknown>;
    /** The device, for the standing approvals of ADR-0096 (shell and file copy only). */
    remoteTarget?: { key: string; label: string };
  }): Promise<boolean>;
}

/** The same key `remote_run` uses for this device (`device:<key>`, ADR-0096 §1). */
function deviceTarget(key: string, name: string | undefined): { key: string; label: string } {
  return { key: remoteTargetKeyForServer(`device:${key}`), label: name ?? key };
}

type Content = JAgentDeskToolResult["content"];

const thenField = z
  .enum(["screenshot", "ui_tree"])
  .optional()
  .describe("Return the screen after the action: a screenshot or the UI tree.");
/** The `then` input of spec 45.3 (a tool argument, not a promise). */
// oxlint-disable-next-line unicorn/no-thenable -- spec 45.3 names this tool argument `then`
const THEN = { then: thenField };
const device = z
  .string()
  .min(1)
  .describe("Device id, `<host id>/<iPhone id>`, or the device name from device_list.");
const point = {
  x: z.number().describe("X in pixels of your last device_screenshot of this display"),
  y: z.number().describe("Y in pixels of your last device_screenshot of this display"),
};
/** ADR-0082 §3: any monitor of a multi-display computer, or all of them stitched. */
const DISPLAY = {
  display: z
    .string()
    .min(1)
    .max(128)
    .optional()
    .describe(
      'Multi-display computers: the display number from device_list ("1", "2"…), or "all" for every display in one picture (coordinates of that picture). Default: the primary display.',
    ),
};

/** Only another agent blocks a device; the person's input shares it (ADR-0074 §1, ADR-0082). */
function inUseLabel(inUseBy: { kind: "agent"; agentTitle: string } | { kind: "user" } | null) {
  return inUseBy?.kind === "agent" ? inUseBy.agentTitle : null;
}

function text(value: string): Content[number] {
  return { type: "text", text: value };
}

function errorResult(message: string): JAgentDeskToolResult {
  return { content: [text(message)], isError: true };
}

export function createDeviceAgentTools(deps: DeviceToolDeps): JAgentDeskToolDefinition[] {
  const { service } = deps;
  const actor = (): DeviceActor & { kind: "agent" } => {
    if (!deps.callerAgentId)
      throw new DeviceToolError("no_agent", "Device tools are only available to agents.");
    return {
      kind: "agent",
      agentId: deps.callerAgentId,
      agentTitle: agentDisplayTitle(deps.callerAgentTitle()),
    };
  };

  const resolve = (ref: string): string => {
    if (service.get(ref)) return ref;
    const matches = service
      .list()
      .filter((entry) => entry.name.toLowerCase() === ref.toLowerCase());
    if (matches.length === 1) return matches[0]!.key;
    if (matches.length > 1)
      throw new DeviceToolError(
        "ambiguous",
        `Several devices are named "${ref}"; use the id from device_list.`,
      );
    throw new DeviceToolError("not_found", `No device "${ref}". Call device_list.`);
  };

  const screenContent = async (
    key: string,
    region?: { x: number; y: number; width: number; height: number },
    display?: DisplayChoice,
  ): Promise<Content> => {
    const shot = await service.screenshot(actor(), key, {
      ...(region ? { region } : {}),
      ...(display ? { display } : {}),
    });
    const { mapping } = shot;
    const on = display ? ` ${display.label}` : "";
    const pass = display ? ` and pass display "${displayArg(key, display)}"` : "";
    return [
      { type: "image", data: Buffer.from(shot.jpeg).toString("base64"), mimeType: "image/jpeg" },
      text(
        `Screenshot ${mapping.width}×${mapping.height} px of ${key}${on} (covers device pixels ${mapping.sourceWidth}×${mapping.sourceHeight} at ${mapping.sourceX},${mapping.sourceY}). Use pixel coordinates of this image for clicks and taps${pass}.`,
      ),
    ];
  };

  /** The argument that names `display` again: its number, or "all". */
  const displayArg = (key: string, display: DisplayChoice): string => {
    if (display.id === "all") return "all";
    const index = (service.get(key)?.displays ?? []).findIndex((d) => d.id === display.id);
    return index >= 0 ? String(index + 1) : display.id;
  };

  /** " on display 2 (HDMI-1, 1280×1024)" for a tool result, "" for the default display. */
  const onDisplay = (display: DisplayChoice | undefined): string =>
    display ? ` on ${display.label}` : "";

  const treeContent = async (key: string, filter?: string): Promise<Content> => {
    const { nodes, truncated } = await service.uiTree(actor(), key, filter);
    const mapping = service.mappingFor(actor(), key);
    const lines = nodes.map((node) => {
      const box = mapping
        ? (() => {
            const a = toImagePoint(mapping, node.bounds.x, node.bounds.y);
            const b = toImagePoint(
              mapping,
              node.bounds.x + node.bounds.width,
              node.bounds.y + node.bounds.height,
            );
            return `[${a.x},${a.y} ${b.x - a.x}×${b.y - a.y}]`;
          })()
        : `[${node.bounds.x},${node.bounds.y} ${node.bounds.width}×${node.bounds.height} device px]`;
      const label = [node.text, node.label, node.value]
        .filter(Boolean)
        .map((value) => JSON.stringify(value))
        .join(" ");
      const flags = [
        node.clickable ? "clickable" : "",
        node.focused ? "focused" : "",
        node.enabled === false ? "disabled" : "",
      ]
        .filter(Boolean)
        .join(",");
      return `${"  ".repeat(Math.min(node.depth, 12))}${node.role} ${label} ${box}${flags ? ` (${flags})` : ""}`;
    });
    return [
      text(
        `${lines.join("\n")}${truncated ? "\n… (truncated; pass filter)" : ""}` ||
          "(empty UI tree)",
      ),
    ];
  };

  const after = async (
    key: string,
    mode: "screenshot" | "ui_tree" | undefined,
    done: string,
    display?: DisplayChoice,
  ): Promise<JAgentDeskToolResult> => {
    if (mode === "screenshot")
      return { content: [text(done), ...(await screenContent(key, undefined, display))] };
    if (mode === "ui_tree") return { content: [text(done), ...(await treeContent(key))] };
    return { content: [text(done)] };
  };

  const localPath = (value: string): string => {
    if (path.isAbsolute(value)) return value;
    const cwd = deps.callerCwd();
    if (!cwd) throw new DeviceToolError("no_cwd", "Use an absolute local path.");
    return path.resolve(cwd, value);
  };

  /** ADR-0074 §1: say so when the person drove the same device in the last 5 s. */
  const withUserNote = (args: unknown, result: JAgentDeskToolResult): JAgentDeskToolResult => {
    const ref = (args as { device?: unknown }).device;
    if (result.isError || typeof ref !== "string") return result;
    let key: string;
    try {
      key = resolve(ref);
    } catch {
      return result;
    }
    if (!service.userActiveRecently(key)) return result;
    return { ...result, content: [...result.content, text(DEVICE_MESSAGES.userAlsoControlling)] };
  };

  function tool<Shape extends z.ZodRawShape>(
    name: string,
    title: string,
    description: string,
    shape: Shape,
    run: (input: z.infer<z.ZodObject<Shape>>) => Promise<JAgentDeskToolResult>,
  ): JAgentDeskToolDefinition {
    const schema = z.object(shape);
    return {
      name,
      title,
      description,
      inputSchema: shape,
      async handler(input: unknown) {
        try {
          const args = schema.parse(input);
          return withUserNote(args, await run(args));
        } catch (error) {
          if (error instanceof DeviceToolError) return errorResult(error.message);
          return errorResult(error instanceof Error ? error.message : String(error));
        }
      },
    };
  }

  const input = async (
    ref: string,
    action: Parameters<RemoteDevicesService["input"]>[2],
    toolName: string,
    displayRef?: string,
  ): Promise<{ key: string; display: DisplayChoice | undefined }> => {
    const key = resolve(ref);
    const display = service.displayChoice(key, displayRef);
    await service.input(actor(), key, action, {
      space: "image",
      toolName,
      ...(display ? { display } : {}),
    });
    return { key, display };
  };

  return [
    tool(
      "device_list",
      "List remote devices",
      "Computers and phones paired with this host through the device agent (spec 45). Shows id, name, platform, state (online, offline, in_use, waiting_for_owner), capabilities and, for computers with several monitors, `displays` (number, name, size, position, primary). Control a device with device_screenshot, device_click, device_type… (pass `display` for another monitor). The first call on a device may wait up to 2 minutes for its owner to allow it.",
      {
        query: z.string().optional().describe("Part of the name"),
        platform: z.enum(["windows", "macos", "linux", "android", "ios"]).optional(),
        state: z.enum(["online", "offline", "in_use", "waiting_for_owner"]).optional(),
      },
      async (args) => {
        const devices = service.list(args).map((entry) => ({
          id: entry.key,
          name: entry.name,
          platform: entry.platform,
          formFactor: entry.formFactor,
          osVersion: entry.osVersion,
          state: entry.state,
          inUseBy: inUseLabel(entry.inUseBy),
          // Omitted from the JSON unless set.
          userAlsoControlling: entry.userControl || undefined,
          pausedByUser: entry.agentPaused || undefined,
          capabilities: entry.capabilities,
          screen: entry.screen,
          displays: displaysForTools(entry.displays),
          fileRoots: entry.fileRoots.map((root) => root.path),
          ownerApproval: entry.policy.mode === "ask" ? "asks each time" : "unattended",
        }));
        return { content: [text(JSON.stringify({ devices }, null, 2))] };
      },
    ),
    tool(
      "device_screenshot",
      "Device screenshot",
      'JPEG of the device screen, longest edge at most 1280 px. Coordinates for later clicks and taps are pixels of the newest screenshot of that display. `region` (pixels of a full screenshot) zooms into part of the screen. `display` picks another monitor or "all" of them.',
      {
        device,
        region: z
          .object({
            x: z.number(),
            y: z.number(),
            width: z.number().positive(),
            height: z.number().positive(),
          })
          .optional(),
        ...DISPLAY,
      },
      async (args) => {
        const key = resolve(args.device);
        const display = service.displayChoice(key, args.display);
        return { content: await screenContent(key, args.region, display) };
      },
    ),
    tool(
      "device_click",
      "Click on device",
      "Mouse click at a point of your last screenshot. Presses on Send, Pay, Buy, Delete, Transfer… ask the user first.",
      {
        device,
        ...point,
        button: z.enum(["left", "right", "middle"]).optional(),
        count: z.number().int().min(1).max(3).optional(),
        ...DISPLAY,
        ...THEN,
      },
      async (args) => {
        const { key, display } = await input(
          args.device,
          {
            kind: "click",
            x: args.x,
            y: args.y,
            button: args.button ?? "left",
            count: args.count ?? 1,
          },
          "device_click",
          args.display,
        );
        return after(
          key,
          args.then,
          `Clicked at ${args.x},${args.y}${onDisplay(display)}`,
          display,
        );
      },
    ),
    tool(
      "device_drag",
      "Drag on device",
      "Press, move and release the mouse between two points of your last screenshot.",
      {
        device,
        from: z.object(point),
        to: z.object(point),
        duration_ms: z.number().int().min(0).max(10_000).optional(),
        ...DISPLAY,
        ...THEN,
      },
      async (args) => {
        const { key, display } = await input(
          args.device,
          {
            kind: "drag",
            from: args.from,
            to: args.to,
            button: "left",
            durationMs: args.duration_ms ?? 300,
          },
          "device_drag",
          args.display,
        );
        return after(key, args.then, `Dragged${onDisplay(display)}`, display);
      },
    ),
    tool(
      "device_type",
      "Type on device",
      "Types text into the focused field of the device (whichever display it is on; `display` only picks the screenshot of `then`).",
      { device, text: z.string().max(10_000), ...DISPLAY, ...THEN },
      async (args) => {
        const { key, display } = await input(
          args.device,
          { kind: "type", text: args.text },
          "device_type",
          args.display,
        );
        return after(
          key,
          args.then,
          `Typed ${args.text.length} characters${onDisplay(display)}`,
          display,
        );
      },
    ),
    tool(
      "device_key",
      "Press keys on device",
      "Presses key chords in order, separated by spaces: `ctrl+s`, `cmd+shift+t`, `enter`, `tab tab enter`. Modifiers: ctrl, alt, shift, cmd (Command on macOS, Windows key elsewhere).",
      { device, keys: z.string().min(1).max(500), ...THEN },
      async (args) => {
        const { key } = await input(
          args.device,
          { kind: "key", keys: args.keys.trim().split(/\s+/) },
          "device_key",
        );
        return after(key, args.then, `Pressed ${args.keys}`);
      },
    ),
    tool(
      "device_scroll",
      "Scroll on device",
      "Scrolls with the mouse wheel at a point: dy > 0 scrolls down, dx > 0 right (notches).",
      {
        device,
        ...point,
        dx: z.number().optional(),
        dy: z.number().optional(),
        ...DISPLAY,
        ...THEN,
      },
      async (args) => {
        const { key, display } = await input(
          args.device,
          { kind: "scroll", x: args.x, y: args.y, dx: args.dx ?? 0, dy: args.dy ?? 3 },
          "device_scroll",
          args.display,
        );
        return after(key, args.then, `Scrolled${onDisplay(display)}`, display);
      },
    ),
    tool(
      "device_tap",
      "Tap on phone",
      "Taps a point of your last screenshot (phones and tablets).",
      { device, ...point, ...THEN },
      async (args) => {
        const { key } = await input(
          args.device,
          { kind: "tap", x: args.x, y: args.y },
          "device_tap",
        );
        return after(key, args.then, `Tapped at ${args.x},${args.y}`);
      },
    ),
    tool(
      "device_swipe",
      "Swipe on phone",
      "Swipes between two points of your last screenshot.",
      {
        device,
        from: z.object(point),
        to: z.object(point),
        duration_ms: z.number().int().min(0).max(10_000).optional(),
        ...THEN,
      },
      async (args) => {
        const { key } = await input(
          args.device,
          { kind: "swipe", from: args.from, to: args.to, durationMs: args.duration_ms ?? 300 },
          "device_swipe",
        );
        return after(key, args.then, "Swiped");
      },
    ),
    tool(
      "device_long_press",
      "Long press on phone",
      "Presses and holds a point of your last screenshot.",
      { device, ...point, duration_ms: z.number().int().min(100).max(10_000).optional(), ...THEN },
      async (args) => {
        const { key } = await input(
          args.device,
          { kind: "long_press", x: args.x, y: args.y, durationMs: args.duration_ms ?? 800 },
          "device_long_press",
        );
        return after(key, args.then, "Long-pressed");
      },
    ),
    tool(
      "device_ui_tree",
      "Device UI tree",
      "Accessibility tree of the device screen with element boxes in pixels of your last screenshot. `filter` keeps elements whose text contains it.",
      { device, filter: z.string().max(200).optional() },
      async (args) => ({ content: await treeContent(resolve(args.device), args.filter) }),
    ),
    tool(
      "device_tap_element",
      "Tap element by text",
      "Finds the on-screen element whose text matches and taps (or clicks) its center.",
      { device, text: z.string().min(1).max(200), ...THEN },
      async (args) => {
        const key = resolve(args.device);
        await service.tapElement(actor(), key, args.text);
        return after(key, args.then, `Tapped "${args.text}"`);
      },
    ),
    tool(
      "device_open",
      "Open app or URL on device",
      "Opens an app (name, bundle id or Android package) or a URL on the device.",
      {
        device,
        app: z.string().max(500).optional(),
        url: z.string().max(4096).optional(),
        ...THEN,
      },
      async (args) => {
        if (!args.app === !args.url) throw new DeviceToolError("bad_request", "Pass app or url.");
        const key = resolve(args.device);
        await service.open(actor(), key, args.app ? { app: args.app } : { url: args.url! });
        return after(key, args.then, `Opened ${args.app ?? args.url}`);
      },
    ),
    tool(
      "device_button",
      "Press device button",
      "Presses a system button: home, back, recents, lock, power, volume_up, volume_down.",
      {
        device,
        button: z.enum(["home", "back", "recents", "lock", "power", "volume_up", "volume_down"]),
        ...THEN,
      },
      async (args) => {
        const key = resolve(args.device);
        await service.button(actor(), key, args.button);
        return after(key, args.then, `Pressed ${args.button}`);
      },
    ),
    tool(
      "device_wait_for",
      "Wait for text on device",
      "Waits until an element with this text is on screen, up to timeout_s (default 10, max 120).",
      {
        device,
        text: z.string().min(1).max(200),
        timeout_s: z.number().min(0).max(120).optional(),
        ...THEN,
      },
      async (args) => {
        const key = resolve(args.device);
        const node = await service.waitFor(
          actor(),
          key,
          args.text,
          Math.round((args.timeout_s ?? 10) * 1000),
        );
        return after(
          key,
          args.then,
          node ? `Found "${args.text}"` : `"${args.text}" did not appear`,
        );
      },
    ),
    tool(
      "device_shell",
      "Run shell command on device",
      "Runs a command in the device's shell (desktop agents; Android in the app's folder). Without background it waits up to timeout_s (default 120) and returns the output; with background it returns a shell_id for device_shell_output. Asks the user first.",
      {
        device,
        command: z.string().min(1).max(100_000),
        cwd: z.string().max(4096).optional(),
        background: z.boolean().optional(),
        timeout_s: z.number().min(1).max(1800).optional(),
      },
      async (args) => {
        const key = resolve(args.device);
        const view = service.get(key);
        if (
          !(await deps.requestPermission({
            name: "device_shell",
            title: `Run on ${view?.name ?? key}`,
            description: args.command,
            input: { device: key, command: args.command, ...(args.cwd ? { cwd: args.cwd } : {}) },
            remoteTarget: deviceTarget(key, view?.name),
          }))
        )
          throw new DeviceToolError("declined", "The user declined");
        const shellId = await service.shellStart(actor(), key, {
          command: args.command,
          ...(args.cwd ? { cwd: args.cwd } : {}),
        });
        if (args.background)
          return { content: [text(JSON.stringify({ shell_id: shellId, running: true }))] };
        await service.shells.waitForExit(shellId, (args.timeout_s ?? 120) * 1000);
        const out = await service.shellOutput(shellId, undefined, 256 * 1024);
        return {
          content: [
            text(
              JSON.stringify({
                shell_id: shellId,
                running: out.running,
                exit_code: out.exitCode,
                output_offset: out.offset,
                next_offset: out.nextOffset,
                truncated_head: out.truncatedHead || out.offset > 0,
              }),
            ),
            text(out.text),
          ],
        };
      },
    ),
    tool(
      "device_shell_output",
      "Device shell output",
      "Output of a device_shell command from `offset` (bytes; default: the last 256 KB) and whether it is still running.",
      {
        shell_id: z.string().min(1),
        offset: z.number().int().min(0).optional(),
        kill: z.boolean().optional().describe("Stop the command"),
      },
      async (args) => {
        if (args.kill)
          await service.shellControl(actor(), args.shell_id, { kind: "kill", signal: "SIGTERM" });
        await service.refreshShell(actor(), args.shell_id);
        const out = await service.shellOutput(args.shell_id, args.offset, 256 * 1024);
        return {
          content: [
            text(
              JSON.stringify({
                shell_id: args.shell_id,
                running: out.running,
                exit_code: out.exitCode,
                offset: out.offset,
                next_offset: out.nextOffset,
                total_bytes: out.totalBytes,
              }),
            ),
            text(out.text),
          ],
        };
      },
    ),
    tool(
      "device_file_push",
      "Send file to device",
      "Copies a file from this host (`from`, absolute or relative to your cwd) to `to` on the device (inside its allowed folders). Large files go in 1 MiB chunks with sha256 and resume after a dropped connection. Asks the user first.",
      { device, from: z.string().min(1), to: z.string().min(1), overwrite: z.boolean().optional() },
      async (args) => {
        const key = resolve(args.device);
        const from = localPath(args.from);
        const view = service.get(key);
        if (
          !(await deps.requestPermission({
            name: "device_file_push",
            title: `Send a file to ${view?.name ?? key}`,
            description: `${from} → ${args.to}`,
            input: { device: key, from, to: args.to },
            remoteTarget: deviceTarget(key, view?.name),
          }))
        )
          throw new DeviceToolError("declined", "The user declined");
        const result = await service.filePush(actor(), key, from, args.to, args.overwrite ?? true);
        if (result.state !== "done")
          throw new DeviceToolError("failed", `Transfer ${result.state}: ${result.error ?? ""}`);
        return {
          content: [
            text(JSON.stringify({ to: args.to, bytes: result.size, resumes: result.resumes })),
          ],
        };
      },
    ),
    tool(
      "device_file_pull",
      "Get file from device",
      "Copies `from` on the device to `to` on this host (absolute or relative to your cwd), resumable, verified with sha256.",
      { device, from: z.string().min(1), to: z.string().min(1) },
      async (args) => {
        const key = resolve(args.device);
        const to = localPath(args.to);
        const result = await service.filePull(actor(), key, args.from, to);
        if (result.state !== "done")
          throw new DeviceToolError("failed", `Transfer ${result.state}: ${result.error ?? ""}`);
        return {
          content: [text(JSON.stringify({ to, bytes: result.size, resumes: result.resumes }))],
        };
      },
    ),
    tool(
      "device_file_list",
      "List device folder",
      "Lists a folder on the device. Allowed folders are in device_list (fileRoots).",
      { device, path: z.string().min(1) },
      async (args) => {
        const result = await service.fileList(actor(), resolve(args.device), args.path);
        return { content: [text(JSON.stringify(result, null, 2))] };
      },
    ),
    tool(
      "device_release",
      "Release device",
      "Gives the device back so other agents can use it (also happens after 2 idle minutes).",
      { device },
      async (args) => {
        const released = service.release(resolve(args.device), actor());
        return { content: [text(released ? "Released" : "You were not holding this device")] };
      },
    ),
  ];
}
