import { useCallback } from "react";
import { useMutation } from "@tanstack/react-query";
import { useFetchQuery } from "@/data/query";
import { useTranslation } from "react-i18next";
import type { TunnelProviderInfo } from "@jagentdesk/protocol/tunnels";
import { useToast } from "@/contexts/toast-context";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";

export interface ServiceTunnels {
  /** Providers a running service can be shared through; empty when none is turned on. */
  providers: TunnelProviderInfo[];
  share: (scriptName: string, providerId: string) => void;
  stopSharing: (scriptName: string) => void;
  isPending: boolean;
}

/**
 * Paseo #11490: share a running workspace service at a public URL through a tunnel provider.
 * Tunnel providers are built-ins that are off by default (ADR-0079), so the Scripts menu shows no
 * Share rows until the user turns one on in Settings.
 */
export function useServiceTunnels(serverId: string, workspaceId: string): ServiceTunnels {
  const { t } = useTranslation();
  const toast = useToast();
  const client = useHostRuntimeClient(serverId);
  const connected = useHostRuntimeIsConnected(serverId);
  const supported = useHostFeature(serverId, "workspaceScriptTunnels");
  const providersQuery = useFetchQuery({
    queryKey: ["tunnel-providers", serverId] as const,
    queryFn: async () => (client ? client.listTunnelProviders() : []),
    enabled: Boolean(client && connected && supported),
    dataShape: "list",
    staleTimeMs: 10_000,
  });
  const providers = (providersQuery.data ?? []).filter(
    (provider) => provider.availability.status === "available",
  );
  const open = useMutation({
    mutationFn: async (input: { scriptName: string; providerId: string }) => {
      if (!client) throw new Error(t("workspace.scripts.tunnel.errorFallback"));
      const result = await client.openWorkspaceScriptTunnel(
        workspaceId,
        input.scriptName,
        input.providerId,
      );
      if (result.error) throw new Error(result.error);
    },
    onError: (error, input) =>
      toast.show(
        error instanceof Error
          ? error.message
          : t("workspace.scripts.tunnel.openFailed", { scriptName: input.scriptName }),
        { variant: "error" },
      ),
  });
  const close = useMutation({
    mutationFn: async (scriptName: string) => {
      if (!client) throw new Error(t("workspace.scripts.tunnel.errorFallback"));
      const result = await client.closeWorkspaceScriptTunnel(workspaceId, scriptName);
      if (result.error) throw new Error(result.error);
    },
    onError: (error, scriptName) =>
      toast.show(
        error instanceof Error
          ? error.message
          : t("workspace.scripts.tunnel.stopFailed", { scriptName }),
        { variant: "error" },
      ),
  });
  const share = useCallback(
    (scriptName: string, providerId: string) => open.mutate({ scriptName, providerId }),
    [open],
  );
  const stopSharing = useCallback((scriptName: string) => close.mutate(scriptName), [close]);
  return {
    providers: supported ? providers : [],
    share,
    stopSharing,
    isPending: open.isPending || close.isPending,
  };
}
