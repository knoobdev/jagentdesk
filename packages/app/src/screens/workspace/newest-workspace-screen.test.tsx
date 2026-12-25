/**
 * @vitest-environment jsdom
 */
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { useIsNewestWorkspaceScreen } from "./newest-workspace-screen";

afterEach(cleanup);

it("only the newest of several workspace screens draws, and closing it brings back the one under it", () => {
  const first = renderHook(useIsNewestWorkspaceScreen);
  expect(first.result.current).toBe(true);

  const second = renderHook(useIsNewestWorkspaceScreen);
  const third = renderHook(useIsNewestWorkspaceScreen);
  expect([first, second, third].map((screen) => screen.result.current)).toEqual([
    false,
    false,
    true,
  ]);

  third.unmount();
  expect([first, second].map((screen) => screen.result.current)).toEqual([false, true]);
  second.unmount();
  expect(first.result.current).toBe(true);
});
