import { useCallback, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import type { WorktreeEntry } from "@jagentdesk/protocol/worktrees";
import {
  AdaptiveModalSheet,
  Button,
  Switch,
  confirmDialog,
  useHostRuntimeClient,
  useToast,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import type { WorktreeRowActions } from "./row";

/**
 * Delete a worktree (spec 03 §18): a running agent blocks it, uncommitted files or unpushed
 * commits need "Delete anyway", and the branch goes only when merged or pushed.
 */
export function DeleteWorktreeSheet({
  serverId,
  entry,
  onClose,
}: {
  serverId: string;
  entry: WorktreeEntry;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  const toast = useToast();
  const [deleteBranch, setDeleteBranch] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const runningAgent = entry.agents.find((agent) => entry.runningAgentIds.includes(agent.agentId));
  const risky = entry.uncommittedFiles > 0 || entry.unpushedCommits > 0;
  const remove = useCallback(async () => {
    if (!client) return;
    setBusy(true);
    setError(null);
    try {
      const result = await client.removeWorktree({
        path: entry.path,
        ...(risky ? { force: true } : {}),
        ...(deleteBranch ? { deleteBranch: true } : {}),
      });
      if (!result.removed) {
        setError(result.error ?? t("worktrees.deleteDialog.delete"));
        return;
      }
      toast.show(t("worktrees.deleted", { name: entry.name }));
      onClose();
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : String(removeError));
    } finally {
      setBusy(false);
    }
  }, [client, deleteBranch, entry.name, entry.path, onClose, risky, t, toast]);
  const handleRemove = useCallback(() => void remove(), [remove]);
  const header = useMemo(
    () => ({ title: t("worktrees.deleteDialog.title", { name: entry.name }) }),
    [entry.name, t],
  );
  const footer = useMemo(
    () => (
      <View style={styles.footer}>
        <Button variant="ghost" size="sm" onPress={onClose}>
          {t("worktrees.deleteDialog.cancel")}
        </Button>
        <Button
          variant="destructive"
          size="sm"
          onPress={handleRemove}
          disabled={busy || Boolean(runningAgent) || !client}
          testID="worktree-delete-confirm"
        >
          {risky ? t("worktrees.deleteDialog.deleteAnyway") : t("worktrees.deleteDialog.delete")}
        </Button>
      </View>
    ),
    [busy, client, handleRemove, onClose, risky, runningAgent, t],
  );
  return (
    <AdaptiveModalSheet
      visible
      onClose={onClose}
      header={header}
      footer={footer}
      desktopMaxWidth={520}
      testID="worktree-delete-sheet"
    >
      <View style={styles.body}>
        <Text style={styles.path} selectable>
          {entry.path}
        </Text>
        <Text style={styles.text}>{t("worktrees.deleteDialog.body")}</Text>
        {entry.createdByJAgentDesk ? null : (
          <Text style={styles.muted}>{t("worktrees.deleteDialog.notCreated")}</Text>
        )}
        {runningAgent ? (
          <Text style={styles.danger} testID="worktree-delete-blocked">
            {t("worktrees.deleteDialog.stopFirst", {
              agent: runningAgent.title?.trim() || t("worktrees.creator.agent"),
            })}
          </Text>
        ) : null}
        {risky ? (
          <View style={styles.list} testID="worktree-delete-risks">
            {entry.uncommittedFiles > 0 ? (
              <Text style={styles.warning}>
                {`• ${t("worktrees.deleteDialog.uncommittedFiles", { count: entry.uncommittedFiles })}`}
              </Text>
            ) : null}
            {entry.unpushedCommits > 0 ? (
              <Text style={styles.warning}>
                {`• ${t("worktrees.deleteDialog.unpushedCommits", { count: entry.unpushedCommits })}`}
              </Text>
            ) : null}
          </View>
        ) : null}
        {entry.branch ? (
          <View style={styles.switchRow}>
            <View style={styles.switchText}>
              <Text style={[styles.text, entry.branchSafeToDelete ? null : styles.disabled]}>
                {t("worktrees.deleteDialog.deleteBranch", { name: entry.branch })}
              </Text>
              {entry.branchSafeToDelete ? null : (
                <Text style={styles.muted}>{t("worktrees.deleteDialog.deleteBranchHint")}</Text>
              )}
            </View>
            <Switch
              value={deleteBranch}
              onValueChange={setDeleteBranch}
              disabled={!entry.branchSafeToDelete}
              testID="worktree-delete-branch"
            />
          </View>
        ) : null}
        {error ? <Text style={styles.danger}>{error}</Text> : null}
      </View>
    </AdaptiveModalSheet>
  );
}

/** Row actions shared by the page and the agent inspector: delete opens the sheet. */
export function useWorktreeActions(serverId: string): {
  actions: WorktreeRowActions;
  deleting: WorktreeEntry | null;
  closeDelete: () => void;
  cleanupIdle: (
    count: number,
    scope: { projectId: string | null; repoRoot: string | null },
  ) => void;
} {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(serverId);
  const toast = useToast();
  const [deleting, setDeleting] = useState<WorktreeEntry | null>(null);
  const prune = useCallback(
    (entry: WorktreeEntry) => {
      client?.pruneWorktrees({ repoRoot: entry.repoRoot }).then(
        (result) => {
          if (result.error) toast.error(result.error);
          else toast.show(t("worktrees.pruned", { count: result.prunedPaths.length }));
          return undefined;
        },
        (error: unknown) => toast.error(error instanceof Error ? error.message : String(error)),
      );
    },
    [client, t, toast],
  );
  const actions = useMemo<WorktreeRowActions>(
    () => ({ onDelete: setDeleting, onPrune: prune }),
    [prune],
  );
  const closeDelete = useCallback(() => setDeleting(null), []);
  const cleanupIdle = useCallback(
    (count: number, scope: { projectId: string | null; repoRoot: string | null }) => {
      void (async () => {
        const confirmed = await confirmDialog({
          title: t("worktrees.cleanupConfirm.title"),
          message: t("worktrees.cleanupConfirm.message", { count }),
          confirmLabel: t("worktrees.cleanupConfirm.confirm"),
          destructive: true,
        });
        if (!confirmed || !client) return;
        try {
          const result = await client.cleanupIdleWorktrees({
            ...(scope.projectId ? { projectId: scope.projectId } : {}),
            ...(scope.repoRoot ? { repoRoot: scope.repoRoot } : {}),
          });
          if (result.error) toast.error(result.error);
          else if (result.failed.length > 0) toast.error(result.failed[0]!.error);
          else toast.show(t("worktrees.cleanedUp", { count: result.removedPaths.length }));
        } catch (error) {
          toast.error(error instanceof Error ? error.message : String(error));
        }
      })();
    },
    [client, t, toast],
  );
  return { actions, deleting, closeDelete, cleanupIdle };
}

const styles = StyleSheet.create((theme: Theme) => ({
  body: { gap: theme.spacing[3] },
  path: { fontSize: 13, fontFamily: theme.fontFamily.mono, color: theme.colors.foregroundMuted },
  text: { fontSize: 14, color: theme.colors.foreground },
  muted: { fontSize: 13, color: theme.colors.foregroundMuted },
  disabled: { color: theme.colors.foregroundMuted },
  warning: { fontSize: 14, fontWeight: "500", color: theme.colors.statusWarning },
  danger: { fontSize: 14, fontWeight: "500", color: theme.colors.statusDanger },
  list: { gap: theme.spacing[1] },
  switchRow: { flexDirection: "row", alignItems: "center", gap: theme.spacing[3] },
  switchText: { flex: 1, gap: 2 },
  footer: { flexDirection: "row", justifyContent: "flex-end", gap: theme.spacing[2] },
}));
