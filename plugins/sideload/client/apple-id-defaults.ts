import type { SideloadAccountSummary } from "@jagentdesk/client/internal/daemon-client";

// Add Apple ID inside another feature's dialog (Devices' Enable touch): an Apple ID that is saved
// but signed out is offered as "Sign in again" instead of a blank form; the terms show only
// before the first Apple ID.
export function appleIdFormDefaults(accounts: readonly SideloadAccountSummary[]): {
  appleId: string;
  needsTerms: boolean;
  source: "native" | "remote";
  url: string;
} {
  const appleIds = accounts.filter((account) => account.auth === "apple_id");
  const signedOut = appleIds.find((account) => !account.signedIn);
  const remote = signedOut?.anisetteSource === "remote";
  return {
    appleId: signedOut?.appleId ?? "",
    needsTerms: appleIds.length === 0,
    source: remote ? "remote" : "native",
    url: remote ? (signedOut?.anisetteUrl ?? "") : "",
  };
}
