import { describe, expect, it } from "vitest";
import {
  buildInternalLink,
  buildInternalLinkRoute,
  isJAgentDeskInternalLinkTarget,
  parseInternalLink,
  type JAgentDeskInternalLinkTarget,
} from "./internal-link.js";

describe("internal JAgentDesk links", () => {
  it("round-trips agent, workspace, and static top-level targets", () => {
    const cases: Array<{ target: JAgentDeskInternalLinkTarget; link: string; route: string }> = [
      {
        target: { kind: "agent", serverId: "server/main", agentId: "agent 123" },
        link: "jagentdesk://h/server%2Fmain/agent/agent%20123",
        route: "/h/server%2Fmain/agent/agent%20123",
      },
      {
        target: { kind: "workspace", serverId: "srv-1", workspaceId: "ws-42" },
        link: "jagentdesk://h/srv-1/workspace/ws-42",
        route: "/h/srv-1/workspace/ws-42",
      },
      {
        target: { kind: "route", route: "/settings" },
        link: "jagentdesk://settings",
        route: "/settings",
      },
      {
        target: { kind: "route", route: "/settings/general" },
        link: "jagentdesk://settings/general",
        route: "/settings/general",
      },
      {
        target: { kind: "route", route: "/settings/notifications" },
        link: "jagentdesk://settings/notifications",
        route: "/settings/notifications",
      },
      {
        target: { kind: "route", route: "/sessions" },
        link: "jagentdesk://sessions",
        route: "/sessions",
      },
      {
        target: { kind: "route", route: "/schedules" },
        link: "jagentdesk://schedules",
        route: "/schedules",
      },
      {
        target: { kind: "route", route: "/open-project" },
        link: "jagentdesk://open-project",
        route: "/open-project",
      },
      {
        target: { kind: "route", route: "/new" },
        link: "jagentdesk://new",
        route: "/new",
      },
    ];

    for (const entry of cases) {
      expect(buildInternalLink(entry.target)).toBe(entry.link);
      expect(buildInternalLinkRoute(entry.target)).toBe(entry.route);
      expect(parseInternalLink(entry.link)).toEqual(entry.target);
      expect(isJAgentDeskInternalLinkTarget(entry.target)).toBe(true);
    }
  });

  it("normalizes uppercase scheme, host, trailing slashes, and settings section casing", () => {
    expect(parseInternalLink("JAGENTDESK://SETTINGS/GENERAL/")).toEqual({
      kind: "route",
      route: "/settings/general",
    });
    expect(parseInternalLink("JAGENTDESK://SESSIONS/")).toEqual({
      kind: "route",
      route: "/sessions",
    });
    expect(parseInternalLink("JAGENTDESK://H/srv-1/agent/a-1")).toEqual({
      kind: "agent",
      serverId: "srv-1",
      agentId: "a-1",
    });
  });

  it("rejects Electron bundle origin, pairing links, query/hash mutations, and unknown routes", () => {
    const rejected = [
      "jagentdesk://app/",
      "jagentdesk://app/h/srv/agent/a1",
      "jagentdesk://app/settings",
      "jagentdesk://pair#offer=abc",
      "jagentdesk://pair#connect=abc",
      "jagentdesk://pair",
      "jagentdesk://h/srv/agent/a1?message=hello",
      "jagentdesk://h/srv/agent/a1#frag",
      "jagentdesk://h/srv/agent/a1/extra",
      "jagentdesk://h/srv/workspace/ws1?open=terminal:t1",
      "jagentdesk://h/srv/unknown/id",
      "jagentdesk://h/srv",
      "jagentdesk://settings/unknown-section",
      "jagentdesk://settings/general/extra",
      "jagentdesk://new?dir=/tmp",
      "jagentdesk://sessions/extra",
      "jagentdesk://unknown",
      "jagentdesk://user@settings",
      "jagentdesk://settings:8080",
      "https://h/srv/agent/a1",
      "jagentdesk://h/%E0%A4%A/agent/a1",
      "not-a-url",
    ];

    for (const candidate of rejected) {
      expect(parseInternalLink(candidate), `expected null for ${candidate}`).toBeNull();
    }
  });

  it("validates runtime target payloads with isJAgentDeskInternalLinkTarget", () => {
    expect(isJAgentDeskInternalLinkTarget(null)).toBe(false);
    expect(isJAgentDeskInternalLinkTarget({})).toBe(false);
    expect(isJAgentDeskInternalLinkTarget({ kind: "agent", serverId: "", agentId: "a" })).toBe(
      false,
    );
    expect(
      isJAgentDeskInternalLinkTarget({ kind: "workspace", serverId: "s", workspaceId: " " }),
    ).toBe(false);
    expect(isJAgentDeskInternalLinkTarget({ kind: "route", route: "/pair" })).toBe(false);
    expect(isJAgentDeskInternalLinkTarget({ kind: "route", route: "/settings/evil" })).toBe(false);
  });
});
