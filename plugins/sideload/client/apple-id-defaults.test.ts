import { describe, expect, it } from "vitest";
import type { SideloadAccountSummary } from "@jagentdesk/client/internal/daemon-client";
import { appleIdFormDefaults } from "./apple-id-defaults";

function account(overrides: Partial<SideloadAccountSummary>): SideloadAccountSummary {
  return {
    id: "apl_a1b2c3",
    appleId: "<apple-id>",
    kind: "free",
    auth: "apple_id",
    teamId: "TEAM000001",
    teamName: "Personal Team",
    keepSignedIn: false,
    anisetteSource: "native",
    anisetteUrl: null,
    createdAt_ms: 0,
    signedIn: true,
    appIdsUsed: 0,
    appIdsLimit: 10,
    nextAppIdAt_ms: null,
    ...overrides,
  } as SideloadAccountSummary;
}

describe("appleIdFormDefaults", () => {
  it("prefills a signed-out Apple ID and shows the terms only before the first one", () => {
    expect(appleIdFormDefaults([])).toEqual({
      appleId: "",
      needsTerms: true,
      source: "native",
      url: "",
    });
    expect(
      appleIdFormDefaults([
        account({ signedIn: false, anisetteSource: "remote", anisetteUrl: "http://<host>:6969" }),
      ]),
    ).toEqual({
      appleId: "<apple-id>",
      needsTerms: false,
      source: "remote",
      url: "http://<host>:6969",
    });
  });
});
