import { useCallback, useMemo, type ReactElement } from "react";
import { Text } from "react-native";
import { useTranslation } from "react-i18next";
import { ArchiveRestore } from "lucide-react-native";
import { StyleSheet, useUnistyles, withUnistyles } from "react-native-unistyles";
import {
  DropdownMenuHint,
  DropdownMenuItem,
  DropdownMenuSubTrigger,
  type MenuPageDefinition,
} from "@/components/ui/dropdown-menu";
import { useProviderIcon } from "@/components/provider-icons";
import { formatCompactTimeAgo } from "@/utils/time";
import { ARCHIVED_AGENTS_PREVIEW_LIMIT } from "../limits";
import type { ArchivedAgent } from "./fetch";
import { useLatestArchivedAgents } from "./head";
import { openArchivedAgent } from "./open";
import { useCanListArchivedAgents, type WorkspaceRef } from "./use-archived-agents";

const PAGE_ID = "archived-agents";
const ThemedArchiveRestore = withUnistyles(ArchiveRestore);
const TRIGGER_ICON = (
  <ThemedArchiveRestore size={16} uniProps={(theme) => ({ color: theme.colors.foregroundMuted })} />
);

function ArchivedAgentRow({ agent }: { agent: ArchivedAgent }) {
  const { t } = useTranslation();
  const { theme } = useUnistyles();
  const open = useCallback(() => openArchivedAgent(agent), [agent]);
  const Icon = useProviderIcon(agent.provider, agent.serverId);
  const leading = useMemo(
    () => <Icon size={16} color={theme.colors.foregroundMuted} />,
    [Icon, theme.colors.foregroundMuted],
  );
  const trailing = useMemo(
    () => (
      <Text style={styles.time} numberOfLines={1}>
        {formatCompactTimeAgo(agent.archivedAt)}
      </Text>
    ),
    [agent.archivedAt],
  );
  return (
    <DropdownMenuItem
      testID={`archived-agents-menu-agent-${agent.id}`}
      leading={leading}
      trailing={trailing}
      onSelect={open}
    >
      {agent.title || t("agentList.fallbackTitle")}
    </DropdownMenuItem>
  );
}

function ArchivedAgentsPage({ serverId, workspaceId }: WorkspaceRef) {
  const { t } = useTranslation();
  const workspace = useMemo(() => ({ serverId, workspaceId }), [serverId, workspaceId]);
  const list = useLatestArchivedAgents(workspace, ARCHIVED_AGENTS_PREVIEW_LIMIT);
  if (list.error) {
    return (
      <DropdownMenuHint testID="archived-agents-menu-error">
        {t("archivedAgents.loadFailed", { message: list.error })}
      </DropdownMenuHint>
    );
  }
  if (list.agents.length === 0) {
    return (
      <DropdownMenuHint testID="archived-agents-menu-empty">
        {list.pending ? t("archivedAgents.loading") : t("archivedAgents.empty")}
      </DropdownMenuHint>
    );
  }
  return (
    <>
      {list.agents.map((agent) => (
        <ArchivedAgentRow key={agent.id} agent={agent} />
      ))}
    </>
  );
}

export interface ArchivedAgentsMenu {
  /** The root row that leads to the page. Null when the host cannot list archived agents. */
  trigger: ReactElement | null;
  pages: MenuPageDefinition[];
}

/**
 * The workspace's archived agents as a page of a header menu: a row on the root, and a page with
 * the latest few. The page fetches from the host on open.
 */
export function useArchivedAgentsMenu(workspace: WorkspaceRef | null): ArchivedAgentsMenu {
  const { t } = useTranslation();
  const supported = useCanListArchivedAgents(workspace?.serverId ?? null);
  const serverId = workspace?.serverId ?? null;
  const workspaceId = workspace?.workspaceId ?? null;
  return useMemo(() => {
    if (!supported || !serverId || !workspaceId) return { trigger: null, pages: [] };
    const title = t("archivedAgents.title");
    return {
      trigger: (
        <DropdownMenuSubTrigger
          id={PAGE_ID}
          leading={TRIGGER_ICON}
          testID="workspace-header-archived-agents"
        >
          {title}
        </DropdownMenuSubTrigger>
      ),
      pages: [
        {
          id: PAGE_ID,
          title,
          content: <ArchivedAgentsPage serverId={serverId} workspaceId={workspaceId} />,
        },
      ],
    };
  }, [serverId, supported, t, workspaceId]);
}

const styles = StyleSheet.create((theme) => ({
  time: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
}));
