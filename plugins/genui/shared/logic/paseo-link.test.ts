import { describe, expect, it } from "vitest";
import { isOpenableUrl, isSafePaseoLink } from "./paseo-link";

describe("isSafePaseoLink", () => {
  it.each([
    "paseo://h/srv_1/agent/a1",
    "paseo://h/srv-1/workspace/ws.2",
    "paseo://settings",
    "paseo://settings/providers",
    "paseo://settings/providers/",
  ])("allows %s", (url) => expect(isSafePaseoLink(url)).toBe(true));

  it.each([
    "paseo://app/anything",
    "paseo://pair#offer=abc",
    "paseo://pair?offer=abc",
    "paseo://h/srv_1/agent/a1?x=1",
    "paseo://h/srv_1/agent/a1#frag",
    "paseo://user@h/srv_1/agent/a1",
    "paseo://h:80/srv_1/agent/a1",
    "paseo://h/srv_1/terminal/t1",
    "paseo://h/srv_1/agent",
    "paseo://h/srv_1/agent/a1/extra",
    "paseo://h/../agent/a1",
    "paseo://h/srv_1/agent/..",
    "paseo://settings/../app",
    "paseo://settings?x=1",
    "paseo:///h/srv_1/agent/a1",
    "paseo://h/srv 1/agent/a1",
    "PASEO://h/srv_1/agent/a1",
    "javascript:alert(1)",
    "",
  ])("refuses %s", (url) => expect(isSafePaseoLink(url)).toBe(false));
});

describe("isOpenableUrl", () => {
  it("accepts web URLs and safe paseo routes only", () => {
    expect(isOpenableUrl("https://example.com")).toBe(true);
    expect(isOpenableUrl("http://example.com")).toBe(true);
    expect(isOpenableUrl("paseo://h/s/agent/a")).toBe(true);
    expect(isOpenableUrl("paseo://pair#offer=x")).toBe(false);
    expect(isOpenableUrl("file:///etc/passwd")).toBe(false);
  });
});
