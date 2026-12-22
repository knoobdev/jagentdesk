import { describe, expect, it } from "vitest";
import { answerThenDeliver } from "./answer";

describe("answerThenDeliver", () => {
  it("marks the answer before delivery finishes", async () => {
    const seen: (string | null)[] = [];
    let release = () => {};
    const done = answerThenDeliver(null, "Ship", (a) => seen.push(a), () => new Promise<void>((r) => (release = r)));
    expect(seen).toEqual(["Ship"]);
    release();
    await done;
    expect(seen).toEqual(["Ship"]);
  });

  it("rolls back to the previous answer and rethrows when delivery fails", async () => {
    const seen: (string | null)[] = [];
    await expect(
      answerThenDeliver(null, "Ship", (a) => seen.push(a), () => Promise.reject(new Error("offline"))),
    ).rejects.toThrow("offline");
    expect(seen).toEqual(["Ship", null]);
  });
});
