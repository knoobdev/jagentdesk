import { expect, test, vi } from "vitest";
import type { MutableDaemonConfig } from "@jagentdesk/protocol/messages";
import { createJAgentDeskToolCatalog } from "./jagentdesk-tools.js";
import type { JAgentDeskToolHostDependencies } from "./jagentdesk-tools.js";

function catalog(tools?: MutableDaemonConfig["tools"]) {
  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    trace: vi.fn(),
    child: vi.fn().mockReturnThis(),
    level: "debug",
  } as unknown as JAgentDeskToolHostDependencies["logger"];
  return createJAgentDeskToolCatalog({
    agentManager: vi.fn() as unknown as JAgentDeskToolHostDependencies["agentManager"],
    agentStorage: vi.fn() as unknown as JAgentDeskToolHostDependencies["agentStorage"],
    providerSnapshotManager:
      vi.fn() as unknown as JAgentDeskToolHostDependencies["providerSnapshotManager"],
    daemonConfigStore: { get: () => ({ tools }) as MutableDaemonConfig },
    logger,
  });
}

test("every core tool group is on when the host never set one (Paseo #11189)", () => {
  const tools = catalog();
  expect(tools.getTool("create_agent")).toBeDefined();
  expect(tools.getTool("create_schedule")).toBeDefined();
});

test("a tool group switched off removes only its tools", () => {
  const tools = catalog({ groups: { schedules: false } });
  expect(tools.getTool("create_schedule")).toBeUndefined();
  expect(tools.getTool("run_schedule_once")).toBeUndefined();
  expect(tools.getTool("create_agent")).toBeDefined();
  expect(tools.getTool("docker_ps")).toBeDefined();
});

test("switching off orchestration keeps tools outside the group", () => {
  const tools = catalog({ groups: { orchestration: false } });
  expect(tools.getTool("create_agent")).toBeUndefined();
  expect(tools.getTool("list_terminals")).toBeUndefined();
  expect(tools.getTool("create_schedule")).toBeDefined();
});

test("a built-in plugin's tool group switched off hides its tools only (ADR-0087)", () => {
  const tools = catalog({ groups: { plugins: { docker: false, memory: false } } });
  expect(tools.getTool("docker_ps")).toBeUndefined();
  expect(tools.getTool("remember")).toBeUndefined();
  expect(tools.getTool("create_agent")).toBeDefined();
  expect(catalog({ groups: { plugins: { docker: true } } }).getTool("docker_ps")).toBeDefined();
});
