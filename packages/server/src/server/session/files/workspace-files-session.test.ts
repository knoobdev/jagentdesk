import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import pino from "pino";
import {
  decodeFileTransferFrame,
  encodeFileTransferFrame,
  FileTransferOpcode,
  type FileTransferFrame,
} from "@jagentdesk/protocol/binary-frames/index";
import {
  WorkspaceFilesSession,
  type WorkspaceFilesSessionHost,
} from "./workspace-files-session.js";
import { DownloadTokenStore } from "../../file-download/token-store.js";
import { DaemonStateGuard } from "../../daemon-state-guard.js";
import type { SessionOutboundMessage } from "../../messages.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

function makeSubsystem(
  options: {
    hasBinaryChannel?: boolean;
    emitBinary?: (frame: Uint8Array) => Promise<void> | void;
    jagentdeskHome?: string;
    worktreesRoot?: string;
    canAccessDaemonState?: () => boolean;
  } = {},
) {
  const emitted: SessionOutboundMessage[] = [];
  const binary: Uint8Array[] = [];
  let hasBinary = options.hasBinaryChannel ?? false;
  const host: WorkspaceFilesSessionHost = {
    emit: (msg) => emitted.push(msg),
    emitBinary: async (frame) => {
      binary.push(frame);
      await options.emitBinary?.(frame);
    },
    hasBinaryChannel: () => hasBinary,
  };
  const jagentdeskHome = options.jagentdeskHome ?? makeDir("workspace-files-home-");
  const subsystem = new WorkspaceFilesSession({
    host,
    downloadTokenStore: new DownloadTokenStore({ ttlMs: 60_000 }),
    jagentdeskHome,
    daemonState: new DaemonStateGuard({
      jagentdeskHome,
      worktreesRoot: options.worktreesRoot,
      canAccessDaemonState: options.canAccessDaemonState,
    }),
    logger: pino({ level: "silent" }),
  });
  return {
    subsystem,
    emitted,
    binary,
    jagentdeskHome,
    setHasBinary: (value: boolean) => {
      hasBinary = value;
    },
  };
}

function uploadFrame(args: Parameters<typeof encodeFileTransferFrame>[0]): FileTransferFrame {
  const frame = decodeFileTransferFrame(encodeFileTransferFrame(args));
  if (!frame) {
    throw new Error("Expected a file transfer frame");
  }
  return frame;
}

describe("WorkspaceFilesSession", () => {
  test("lists directory entries", async () => {
    const cwd = makeDir("workspace-files-list-");
    writeFileSync(join(cwd, "a.txt"), "alpha");
    const { subsystem, emitted } = makeSubsystem();

    await subsystem.handleFileExplorerRequest({
      type: "file_explorer_request",
      cwd,
      path: ".",
      mode: "list",
      requestId: "req-list",
    });

    expect(emitted).toHaveLength(1);
    const message = emitted[0];
    if (message.type !== "file_explorer_response") {
      throw new Error(`expected file_explorer_response, got ${message.type}`);
    }
    expect(message.payload.error).toBeNull();
    expect(message.payload.directory).not.toBeNull();
  });

  test("reads file content inline when the client has no binary channel", async () => {
    const cwd = makeDir("workspace-files-read-");
    writeFileSync(join(cwd, "notes.txt"), "hello world");
    const { subsystem, emitted, binary } = makeSubsystem({ hasBinaryChannel: false });

    await subsystem.handleFileExplorerRequest({
      type: "file_explorer_request",
      cwd,
      path: "notes.txt",
      mode: "file",
      requestId: "req-read",
      acceptBinary: true,
    });

    expect(binary).toEqual([]);
    expect(emitted).toHaveLength(1);
    const message = emitted[0];
    if (message.type !== "file_explorer_response") {
      throw new Error(`expected file_explorer_response, got ${message.type}`);
    }
    expect(message.payload.error).toBeNull();
    expect(message.payload.file).not.toBeNull();
  });

  test("streams binary frames when the client accepts binary and has a channel", async () => {
    const cwd = makeDir("workspace-files-binary-");
    writeFileSync(join(cwd, "notes.txt"), "hello world");
    const { subsystem, emitted, binary } = makeSubsystem({ hasBinaryChannel: true });

    await subsystem.handleFileExplorerRequest({
      type: "file_explorer_request",
      cwd,
      path: "notes.txt",
      mode: "file",
      requestId: "req-binary",
      acceptBinary: true,
    });

    expect(emitted).toEqual([]);
    expect(binary).toHaveLength(3);
    const opcodes = binary.map((frame) => decodeFileTransferFrame(frame)?.opcode);
    expect(opcodes).toEqual([
      FileTransferOpcode.FileBegin,
      FileTransferOpcode.FileChunk,
      FileTransferOpcode.FileEnd,
    ]);
  });

  test("streams a real file larger than the socket limit as paced ordered chunks", async () => {
    const cwd = makeDir("workspace-files-large-binary-");
    const fileBytes = Buffer.alloc(8 * 1024 * 1024 + 123);
    for (let index = 0; index < fileBytes.length; index += 1) {
      fileBytes[index] = index % 251;
    }
    writeFileSync(join(cwd, "large.bin"), fileBytes);

    let releaseFirstChunk: (() => void) | undefined;
    const firstChunkSent = new Promise<void>((resolve) => {
      releaseFirstChunk = resolve;
    });
    let chunkSends = 0;
    const { subsystem, emitted, binary } = makeSubsystem({
      hasBinaryChannel: true,
      emitBinary: async (frame) => {
        if (decodeFileTransferFrame(frame)?.opcode !== FileTransferOpcode.FileChunk) return;
        chunkSends += 1;
        if (chunkSends === 1) await firstChunkSent;
      },
    });

    const transfer = subsystem.handleFileExplorerRequest({
      type: "file_explorer_request",
      cwd,
      path: "large.bin",
      mode: "file",
      requestId: "req-large-binary",
      acceptBinary: true,
    });

    await expect.poll(() => chunkSends).toBe(1);
    expect(binary.map((frame) => decodeFileTransferFrame(frame)?.opcode)).toEqual([
      FileTransferOpcode.FileBegin,
      FileTransferOpcode.FileChunk,
    ]);

    await subsystem.handleFileExplorerRequest({
      type: "file_explorer_request",
      cwd,
      path: ".",
      mode: "list",
      requestId: "req-unrelated-list",
    });
    expect(emitted).toEqual([
      expect.objectContaining({
        type: "file_explorer_response",
        payload: expect.objectContaining({ requestId: "req-unrelated-list", error: null }),
      }),
    ]);

    releaseFirstChunk?.();
    await transfer;

    const frames = binary.map((frame) => decodeFileTransferFrame(frame));
    const chunks = frames.flatMap((frame) =>
      frame?.opcode === FileTransferOpcode.FileChunk ? [frame.payload] : [],
    );
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.byteLength <= 256 * 1024)).toBe(true);
    expect(
      Buffer.compare(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))), fileBytes),
    ).toBe(0);
    expect(frames.at(0)?.opcode).toBe(FileTransferOpcode.FileBegin);
    expect(frames.at(-1)?.opcode).toBe(FileTransferOpcode.FileEnd);
    expect(emitted).toHaveLength(1);
  }, 30_000);

  test("rejects an empty file-explorer cwd with an error envelope", async () => {
    const { subsystem, emitted } = makeSubsystem();

    await subsystem.handleFileExplorerRequest({
      type: "file_explorer_request",
      cwd: "  ",
      path: ".",
      mode: "list",
      requestId: "req-empty",
    });

    expect(emitted).toEqual([
      {
        type: "file_explorer_response",
        payload: expect.objectContaining({
          error: "cwd is required",
          directory: null,
          file: null,
          requestId: "req-empty",
        }),
      },
    ]);
  });

  test("issues a download token for a real file", async () => {
    const cwd = makeDir("workspace-files-token-");
    writeFileSync(join(cwd, "report.txt"), "hello world");
    const { subsystem, emitted } = makeSubsystem();

    await subsystem.handleFileDownloadTokenRequest({
      type: "file_download_token_request",
      cwd,
      path: "report.txt",
      requestId: "req-token",
    });

    expect(emitted).toHaveLength(1);
    const message = emitted[0];
    if (message.type !== "file_download_token_response") {
      throw new Error(`expected file_download_token_response, got ${message.type}`);
    }
    expect(message.payload.error).toBeNull();
    expect(typeof message.payload.token).toBe("string");
    expect(message.payload.fileName).toBe("report.txt");
    expect(message.payload.size).toBe(11);
  });

  test("rejects an empty download-token cwd with an error envelope", async () => {
    const { subsystem, emitted } = makeSubsystem();

    await subsystem.handleFileDownloadTokenRequest({
      type: "file_download_token_request",
      cwd: "",
      path: "report.txt",
      requestId: "req-token-empty",
    });

    expect(emitted).toEqual([
      {
        type: "file_download_token_response",
        payload: expect.objectContaining({
          token: null,
          error: "cwd is required",
          requestId: "req-token-empty",
        }),
      },
    ]);
  });

  test("responds to a project icon request", async () => {
    const cwd = makeDir("workspace-files-icon-");
    const { subsystem, emitted } = makeSubsystem();

    await subsystem.handleProjectIconRequest({
      type: "project_icon_request",
      cwd,
      requestId: "req-icon",
    });

    expect(emitted).toHaveLength(1);
    const message = emitted[0];
    if (message.type !== "project_icon_response") {
      throw new Error(`expected project_icon_response, got ${message.type}`);
    }
    expect(message.payload.cwd).toBe(cwd);
    expect(message.payload.error).toBeNull();
  });

  test("round-trips an upload through transfer frames", async () => {
    const { subsystem, emitted, jagentdeskHome } = makeSubsystem();

    subsystem.handleFileUploadRequest({
      type: "file.upload.request",
      fileName: "notes.txt",
      mimeType: "text/plain",
      size: 11,
      modifiedAt: "2026-05-02T00:00:00.000Z",
      requestId: "req-upload",
    });
    await subsystem.handleFileTransferFrame(
      uploadFrame({
        opcode: FileTransferOpcode.FileBegin,
        requestId: "req-upload",
        metadata: {
          mime: "text/plain",
          size: 11,
          encoding: "binary",
          modifiedAt: "2026-05-02T00:00:00.000Z",
          fileName: "notes.txt",
        },
      }),
    );
    await subsystem.handleFileTransferFrame(
      uploadFrame({
        opcode: FileTransferOpcode.FileChunk,
        requestId: "req-upload",
        payload: new TextEncoder().encode("hello world"),
      }),
    );
    await subsystem.handleFileTransferFrame(
      uploadFrame({ opcode: FileTransferOpcode.FileEnd, requestId: "req-upload" }),
    );

    const message = emitted.find((entry) => entry.type === "file.upload.response");
    if (message?.type !== "file.upload.response") {
      throw new Error("expected a file.upload.response message");
    }
    expect(message.payload.error).toBeNull();
    expect(message.payload.file?.fileName).toBe("notes.txt");
    expect(
      readFileSync(join(jagentdeskHome, "uploads", "upload_req-upload", "notes.txt"), "utf8"),
    ).toBe("hello world");
  });
});

describe("WorkspaceFilesSession daemon state", () => {
  const DENIED = "Access to JAgentDesk daemon state is not allowed";

  /**
   * A machine root holding the daemon home (with its secrets and a managed
   * worktree) next to an ordinary project. Clients choose `cwd`, so the root
   * stands in for `/` or the user's home.
   */
  function makeMachine() {
    const root = makeDir("workspace-files-machine-");
    const home = join(root, "jagentdesk-home");
    const worktree = join(home, "worktrees", "proj", "feature");
    const project = join(root, "project");
    mkdirSync(worktree, { recursive: true });
    mkdirSync(join(home, "uploads", "upload-1"), { recursive: true });
    mkdirSync(join(home, "plans"));
    mkdirSync(join(home, "terminal-worker"));
    mkdirSync(project);
    writeFileSync(join(home, "local-credential"), "secret-credential");
    writeFileSync(join(home, "local-credential.abc.tmp"), "secret-tmp");
    writeFileSync(join(home, "daemon-keypair.json"), '{"secretKey":"k"}');
    writeFileSync(join(home, ".daemon-keypair.json.123.abc"), '{"secretKey":"k-tmp"}');
    writeFileSync(join(home, "hub-relationship.json"), '{"token":"hub-secret"}');
    writeFileSync(join(home, ".hub-relationship.json.123.abc"), '{"token":"hub-tmp"}');
    writeFileSync(join(home, "hub-relationship.invalid-1.json"), '{"token":"hub-quarantine"}');
    writeFileSync(join(home, "hub-credentials.json"), '{"token":"cli-secret"}');
    writeFileSync(join(home, ".hub-credentials.json.123.abc.tmp"), '{"token":"cli-tmp"}');
    writeFileSync(join(home, "hosts.json"), '{"hosts":[]}');
    writeFileSync(join(home, ".hosts-abc.tmp"), '{"hosts":[]}');
    writeFileSync(join(home, "terminal-worker", "worker.json"), '{"secret":"tw-secret"}');
    writeFileSync(join(home, "config.json"), "{}");
    writeFileSync(join(home, "daemon.log"), "daemon started\n");
    writeFileSync(join(worktree, "README.md"), "worktree file");
    writeFileSync(join(home, "uploads", "upload-1", "pasted.txt"), "uploaded");
    writeFileSync(join(home, "plans", "feature.md"), "# Plan");
    writeFileSync(join(project, "notes.txt"), "project file");
    symlinkSync(join(home, "local-credential"), join(project, "credential-link"));
    symlinkSync(join(home, "local-credential"), join(worktree, "credential-link"));
    symlinkSync(home, join(project, "home-link"));
    return { root, home, worktree, project };
  }

  async function readFile(
    subsystem: WorkspaceFilesSession,
    emitted: SessionOutboundMessage[],
    cwd: string,
    path: string,
  ) {
    emitted.length = 0;
    await subsystem.handleFileExplorerRequest({
      type: "file_explorer_request",
      cwd,
      path,
      mode: "file",
      requestId: "req-read",
    });
    const message = emitted[0];
    if (message?.type !== "file_explorer_response") throw new Error("expected a response");
    return message.payload;
  }

  test.each([
    ["the daemon home as cwd", (m: ReturnType<typeof makeMachine>) => [m.home, "local-credential"]],
    [
      "a path into the daemon home",
      (m: ReturnType<typeof makeMachine>) => [m.root, "jagentdesk-home/daemon-keypair.json"],
    ],
    [
      "a `..` traversal",
      (m: ReturnType<typeof makeMachine>) => [
        m.root,
        "project/../jagentdesk-home/local-credential",
      ],
    ],
    [
      "a symlinked file",
      (m: ReturnType<typeof makeMachine>) => [m.root, "project/credential-link"],
    ],
    [
      "a symlinked directory",
      (m: ReturnType<typeof makeMachine>) => [m.root, "project/home-link/local-credential"],
    ],
    [
      "a symlink in a managed worktree",
      (m: ReturnType<typeof makeMachine>) => [
        m.root,
        "jagentdesk-home/worktrees/proj/feature/credential-link",
      ],
    ],
  ])("refuses to read daemon secrets through %s", async (_name, target) => {
    const machine = makeMachine();
    const { subsystem, emitted } = makeSubsystem({ jagentdeskHome: machine.home });
    const [cwd, path] = target(machine);

    const payload = await readFile(subsystem, emitted, cwd, path);

    expect(payload.file).toBeNull();
    expect(payload.error).toBe(DENIED);
  });

  test("refuses to stream daemon secrets as binary frames", async () => {
    const machine = makeMachine();
    const { subsystem, emitted, binary } = makeSubsystem({
      jagentdeskHome: machine.home,
      hasBinaryChannel: true,
    });

    await subsystem.handleFileExplorerRequest({
      type: "file_explorer_request",
      cwd: machine.home,
      path: "local-credential",
      mode: "file",
      requestId: "req-stream",
      acceptBinary: true,
    });

    expect(binary).toEqual([]);
    expect(emitted).toMatchObject([
      { type: "file_explorer_response", payload: { file: null, error: DENIED } },
    ]);
  });

  test("refuses to list the daemon home", async () => {
    const machine = makeMachine();
    const { subsystem, emitted } = makeSubsystem({ jagentdeskHome: machine.home });

    for (const [cwd, path] of [
      [machine.home, "."],
      [machine.root, "jagentdesk-home"],
      [machine.project, "home-link"],
    ]) {
      emitted.length = 0;
      await subsystem.handleFileExplorerRequest({
        type: "file_explorer_request",
        cwd,
        path,
        mode: "list",
        requestId: "req-list",
      });
      expect(emitted).toMatchObject([
        { type: "file_explorer_response", payload: { directory: null, error: DENIED } },
      ]);
    }
  });

  test("refuses a download token for daemon secrets", async () => {
    const machine = makeMachine();
    const { subsystem, emitted } = makeSubsystem({ jagentdeskHome: machine.home });

    await subsystem.handleFileDownloadTokenRequest({
      type: "file_download_token_request",
      cwd: machine.root,
      path: "project/credential-link",
      requestId: "req-token",
    });

    expect(emitted).toMatchObject([
      { type: "file_download_token_response", payload: { token: null, error: DENIED } },
    ]);
  });

  test("refuses to watch daemon secrets", async () => {
    const machine = makeMachine();
    const { subsystem, emitted } = makeSubsystem({ jagentdeskHome: machine.home });

    await subsystem.handleFileSubscribeRequest({
      type: "fs.file.subscribe.request",
      subscriptionId: "sub-secret",
      cwd: machine.home,
      path: "daemon-keypair.json",
      requestId: "req-subscribe",
    });

    expect(emitted).toMatchObject([
      {
        type: "fs.file.subscribe.response",
        payload: { initial: { status: "error", error: DENIED } },
      },
    ]);
    subsystem.dispose();
  });

  test("refuses to change daemon state", async () => {
    const machine = makeMachine();
    const { subsystem, emitted } = makeSubsystem({ jagentdeskHome: machine.home });

    await subsystem.handleFileWriteRequest({
      type: "fs.file.write.request",
      cwd: machine.home,
      path: "config.json",
      content: '{"auth":null}',
      requestId: "req-write",
    });
    expect(emitted).toMatchObject([
      { type: "fs.file.write.response", payload: { result: { status: "error", error: DENIED } } },
    ]);
    expect(readFileSync(join(machine.home, "config.json"), "utf8")).toBe("{}");
  });

  test("keeps files in managed worktrees, uploads, plans, and ordinary projects readable", async () => {
    const machine = makeMachine();
    const { subsystem, emitted } = makeSubsystem({ jagentdeskHome: machine.home });

    for (const [cwd, path, content] of [
      [machine.worktree, "README.md", "worktree file"],
      [machine.root, "jagentdesk-home/worktrees/proj/feature/README.md", "worktree file"],
      [join(machine.home, "uploads", "upload-1"), "pasted.txt", "uploaded"],
      [machine.root, "jagentdesk-home/plans/feature.md", "# Plan"],
      [machine.project, "notes.txt", "project file"],
    ]) {
      const payload = await readFile(subsystem, emitted, cwd, path);
      expect(payload.error).toBeNull();
      expect(payload.file?.content).toBe(content);
    }

    emitted.length = 0;
    await subsystem.handleFileDownloadTokenRequest({
      type: "file_download_token_request",
      cwd: machine.worktree,
      path: "README.md",
      requestId: "req-token",
    });
    expect(emitted).toMatchObject([
      { type: "file_download_token_response", payload: { error: null, fileName: "README.md" } },
    ]);
  });

  test("keeps a configured worktrees root inside the daemon home readable", async () => {
    const machine = makeMachine();
    const custom = join(machine.home, "custom-worktrees", "proj");
    mkdirSync(custom, { recursive: true });
    writeFileSync(join(custom, "README.md"), "custom worktree file");
    const { subsystem, emitted } = makeSubsystem({
      jagentdeskHome: machine.home,
      worktreesRoot: "custom-worktrees",
    });

    const payload = await readFile(subsystem, emitted, custom, "README.md");

    expect(payload.error).toBeNull();
    expect(payload.file?.content).toBe("custom worktree file");
  });

  test("lets owners read, list, and edit daemon settings and logs while blanket-banning secrets", async () => {
    const machine = makeMachine();
    let isOwner = true;
    const { subsystem, emitted } = makeSubsystem({
      jagentdeskHome: machine.home,
      canAccessDaemonState: () => isOwner,
    });

    // Owner can read config.json and daemon.log
    const configPayload = await readFile(subsystem, emitted, machine.home, "config.json");
    expect(configPayload.error).toBeNull();
    expect(configPayload.file?.content).toBe("{}");

    const logPayload = await readFile(subsystem, emitted, machine.home, "daemon.log");
    expect(logPayload.error).toBeNull();
    expect(logPayload.file?.content).toBe("daemon started\n");

    // Owner can list $JAGENTDESK_HOME, and secret entries are filtered out
    emitted.length = 0;
    await subsystem.handleFileExplorerRequest({
      type: "file_explorer_request",
      cwd: machine.home,
      path: ".",
      mode: "list",
      requestId: "req-owner-list",
    });
    const listMessage = emitted[0];
    if (listMessage?.type !== "file_explorer_response") throw new Error("expected list response");
    expect(listMessage.payload.error).toBeNull();
    const names = (listMessage.payload.directory?.entries ?? []).map((entry) => entry.name);
    expect(names).toContain("config.json");
    expect(names).toContain("daemon.log");
    expect(names).not.toContain("local-credential");
    expect(names).not.toContain("local-credential.abc.tmp");
    expect(names).not.toContain("daemon-keypair.json");
    expect(names).not.toContain(".daemon-keypair.json.123.abc");
    expect(names).not.toContain("hub-relationship.json");
    expect(names).not.toContain(".hub-relationship.json.123.abc");
    expect(names).not.toContain("hub-relationship.invalid-1.json");
    expect(names).not.toContain("hub-credentials.json");
    expect(names).not.toContain(".hub-credentials.json.123.abc.tmp");
    expect(names).not.toContain("hosts.json");
    expect(names).not.toContain(".hosts-abc.tmp");
    expect(names).not.toContain("terminal-worker");

    // Owner still cannot read any blanket-banned secret directly or through symlinks
    for (const [cwd, secretPath] of [
      [machine.home, "local-credential"],
      [machine.home, "local-credential.abc.tmp"],
      [machine.home, "daemon-keypair.json"],
      [machine.home, ".daemon-keypair.json.123.abc"],
      [machine.home, "hub-relationship.json"],
      [machine.home, ".hub-relationship.json.123.abc"],
      [machine.home, "hub-relationship.invalid-1.json"],
      [machine.home, "hub-credentials.json"],
      [machine.home, ".hub-credentials.json.123.abc.tmp"],
      [machine.home, "hosts.json"],
      [machine.home, ".hosts-abc.tmp"],
      [machine.home, "terminal-worker/worker.json"],
      [machine.root, "project/credential-link"],
    ]) {
      const payload = await readFile(subsystem, emitted, cwd, secretPath);
      expect(payload.file).toBeNull();
      expect(payload.error).toBe(DENIED);
    }

    // Revoking owner authority immediately blocks config.json and daemon.log
    isOwner = false;
    const revokedConfig = await readFile(subsystem, emitted, machine.home, "config.json");
    expect(revokedConfig.file).toBeNull();
    expect(revokedConfig.error).toBe(DENIED);
  });

  // JAgentDesk: encrypted secret stores at any depth, push tokens and paired devices.
  test("refuses JAgentDesk secret stores even to owners", async () => {
    const machine = makeMachine();
    const store = join(machine.home, "builtin-plugins", "mcp-manager");
    mkdirSync(store, { recursive: true });
    writeFileSync(join(store, "secret.key"), "store-key");
    writeFileSync(join(store, "secrets.json"), '{"token":"t"}');
    writeFileSync(join(store, "notes.txt"), "plain");
    writeFileSync(join(machine.home, "push-tokens.json"), "[]");
    writeFileSync(join(machine.home, "paired-devices.json"), "[]");
    const { subsystem, emitted } = makeSubsystem({
      jagentdeskHome: machine.home,
      canAccessDaemonState: () => true,
    });
    for (const secretPath of [
      "builtin-plugins/mcp-manager/secret.key",
      "builtin-plugins/mcp-manager/secrets.json",
      "push-tokens.json",
      "paired-devices.json",
    ]) {
      const payload = await readFile(subsystem, emitted, machine.home, secretPath);
      expect(payload.error).toBe(DENIED);
    }
    const plain = await readFile(
      subsystem,
      emitted,
      machine.home,
      "builtin-plugins/mcp-manager/notes.txt",
    );
    expect(plain.file?.content).toBe("plain");
  });
});
