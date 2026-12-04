import { useMemo } from "react";
import type { BuiltinAppleAccountSetupProps } from "../../../packages/app/src/plugins/builtin/host-api";
import { appleIdFormDefaults } from "./apple-id-defaults";
import { AppleIdForm } from "./apple-id-form";
import { useSideloadAccounts, useSideloadPrompt } from "./queries";
import { TwoFactorCard } from "./two-factor-card";

// Apple ID sign-in for Devices' Enable touch (spec 27.4), offered through the client host's
// `appleAccountSetup` slot so Devices never imports Sideload (ADR-0085). The account is saved for
// Sideload too.
export function SideloadAppleAccountSetup({
  client,
  serverId,
  mode,
  onSignedIn,
  onCancel,
}: BuiltinAppleAccountSetupProps) {
  const prompt = useSideloadPrompt(client);
  const accounts = useSideloadAccounts(client, serverId);
  const defaults = useMemo(() => appleIdFormDefaults(accounts.data ?? []), [accounts.data]);
  if (mode === "verification")
    return prompt ? <TwoFactorCard client={client} prompt={prompt} /> : null;
  if (accounts.isLoading) return null;
  return (
    <AppleIdForm
      client={client}
      serverId={serverId}
      initialAppleId={defaults.appleId}
      initialSource={defaults.source}
      initialUrl={defaults.url}
      needsTerms={defaults.needsTerms}
      prompt={prompt}
      onSignedIn={onSignedIn}
      onCancel={onCancel}
      embedded
    />
  );
}
