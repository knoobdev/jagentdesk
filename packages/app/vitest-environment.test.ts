import { expect, it } from "vitest";

it("the test environment loads Expo Image", async () => {
  const { Image } = await import("expo-image");

  expect(Image).toEqual(expect.any(Function));
});
