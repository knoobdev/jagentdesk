import { expect, it } from "vitest";
import { genuiOptedOut, GENUI_OFF_MARKER } from "./opt-out";

it("opts out paseo-bots agents and agents carrying the marker", () => {
  expect(genuiOptedOut("You are Robin, a personal bot running inside Paseo. Be brief.")).toBe(true);
  expect(genuiOptedOut(`Hello\n${GENUI_OFF_MARKER}`)).toBe(true);
});

it("keeps ordinary agents opted in", () => {
  expect(genuiOptedOut("")).toBe(false);
  expect(genuiOptedOut("You are a coding agent.")).toBe(false);
});
