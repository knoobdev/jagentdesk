import { describe, expect, it } from "vitest";
import { isOpenableUrl, isSafeJAgentDeskLink } from "./jagentdesk-link";

describe("isSafeJAgentDeskLink", () => {
  it.each([
    "jagentdesk://h/srv_1/agent/a1",
    "jagentdesk://h/srv-1/workspace/ws.2",
    "jagentdesk://settings",
    "jagentdesk://settings/providers",
    "jagentdesk://settings/providers/",
  ])("allows %s", (url) => expect(isSafeJAgentDeskLink(url)).toBe(true));

  it.each([
    "jagentdesk://app/anything",
    "jagentdesk://pair#offer=abc",
    "jagentdesk://pair?offer=abc",
    "jagentdesk://h/srv_1/agent/a1?x=1",
    "jagentdesk://h/srv_1/agent/a1#frag",
    "jagentdesk://user@h/srv_1/agent/a1",
    "jagentdesk://h:80/srv_1/agent/a1",
    "jagentdesk://h/srv_1/terminal/t1",
    "jagentdesk://h/srv_1/agent",
    "jagentdesk://h/srv_1/agent/a1/extra",
    "jagentdesk://h/../agent/a1",
    "jagentdesk://h/srv_1/agent/..",
    "jagentdesk://settings/../app",
    "jagentdesk://settings?x=1",
    "jagentdesk:///h/srv_1/agent/a1",
    "jagentdesk://h/srv 1/agent/a1",
    "PASEO://h/srv_1/agent/a1",
    "javascript:alert(1)",
    "",
  ])("refuses %s", (url) => expect(isSafeJAgentDeskLink(url)).toBe(false));
});

describe("isOpenableUrl", () => {
  it("accepts web URLs and safe jagentdesk routes only", () => {
    expect(isOpenableUrl("https://example.com")).toBe(true);
    expect(isOpenableUrl("http://example.com")).toBe(true);
    expect(isOpenableUrl("jagentdesk://h/s/agent/a")).toBe(true);
    expect(isOpenableUrl("jagentdesk://pair#offer=x")).toBe(false);
    expect(isOpenableUrl("file:///etc/passwd")).toBe(false);
  });
});
