import { ClientError } from "@opencode/client";
import { describe, expect, test } from "vitest";

import { isOpenCodeLocationNotFound, isOpenCodeSessionGone } from "./http-error.js";
import { validateOpenCodeResponse } from "./v2/http-response.js";

async function failure(response: Response): Promise<unknown> {
  try {
    await validateOpenCodeResponse("http://127.0.0.1/api/session/child/permission", response);
  } catch (error) {
    // @opencode/client reports what its fetch throws as a transport error with that cause.
    return new ClientError("Transport", { cause: error });
  }
  throw new Error("expected the response to be rejected");
}

describe("OpenCode session-gone errors", () => {
  test("a 404 or 410 from a session route means the session is gone", async () => {
    expect(isOpenCodeSessionGone(await failure(Response.json({}, { status: 404 })))).toBe(true);
    expect(isOpenCodeSessionGone(await failure(new Response(null, { status: 410 })))).toBe(true);
    const location = await failure(
      Response.json({ _tag: "LocationNotFoundError" }, { status: 404 }),
    );
    expect(isOpenCodeSessionGone(location)).toBe(true);
    expect(isOpenCodeLocationNotFound(location)).toBe(true);
    expect(isOpenCodeSessionGone({ _tag: "SessionNotFoundError", sessionID: "child" })).toBe(true);
  });

  test("server failures and incompatible servers are not a gone session", async () => {
    expect(isOpenCodeSessionGone(await failure(Response.json({}, { status: 500 })))).toBe(false);
    const html = await failure(
      new Response("<html></html>", { status: 404, headers: { "content-type": "text/html" } }),
    );
    expect(isOpenCodeSessionGone(html)).toBe(false);
    expect(isOpenCodeSessionGone(new Error("socket hang up"))).toBe(false);
  });
});
