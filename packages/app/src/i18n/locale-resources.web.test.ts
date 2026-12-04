import { describe, expect, it } from "vitest";
import { readLocaleResource } from "./locale-resources.web";

function read(language: string): { sync: boolean; result: Promise<unknown> } {
  let sync = true;
  const result = new Promise((resolve, reject) => {
    readLocaleResource(
      language,
      (resource) => resolve({ resource, sync }),
      (error) => reject(error),
    );
  });
  sync = false;
  return { sync, result };
}

describe("web locale chunks", () => {
  it("loads a locale other than English asynchronously, as its own chunk", async () => {
    const { result } = read("fr");
    const { resource, sync } = (await result) as {
      resource: { common: { actions: { cancel: string } } };
      sync: boolean;
    };
    expect(sync).toBe(false);
    expect(resource.common.actions.cancel).toBe("Annuler");
  });

  it("answers no resource for a language it does not ship", async () => {
    const { result } = read("xx");
    expect(await result).toEqual({ resource: undefined, sync: true });
  });
});
