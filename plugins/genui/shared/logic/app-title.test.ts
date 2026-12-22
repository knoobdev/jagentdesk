import { describe, expect, it } from "vitest";
import { appTitle } from "./app-title";

describe("appTitle", () => {
  it("uses <title>", () => {
    expect(appTitle("<html><head><title>Pine &amp; Ridge</title></head></html>")).toBe("Pine & Ridge");
  });
  it("falls back to h1 with tags stripped", () => {
    expect(appTitle("<body><h1 class=x>Hello <b>you</b></h1></body>")).toBe("Hello you");
  });
  it("falls back to a default", () => {
    expect(appTitle("<div>hi</div>")).toBe("Interactive app");
    expect(appTitle("<title> </title>")).toBe("Interactive app");
  });
});
