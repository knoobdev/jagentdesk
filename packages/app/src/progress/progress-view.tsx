import type { ReactElement } from "react";
import { ScrollView, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import type {
  AgentProgress,
  AgentProgressBoard,
  AgentProgressCoder,
  AgentProgressItem,
  AgentProgressItemStatus,
  AgentProgressWait,
} from "@jagentdesk/protocol/agent-progress";
import { formatTimeAgo } from "@/utils/time";
import { describeWait, itemStatus } from "./format";
import { useAgentProgress } from "./use-agent-progress";

/**
 * The agent's progress (ADR-0073 §5): the board it reported, then what JAgentDesk inferred —
 * the ledger, coders it started from its shell, and what waiting tasks wait for. Shown in the
 * desktop inspector, the phone sheet, and a waiting background task's Progress tab
 * (`waitItemId`, which puts that task's wait first).
 */
export function ProgressView({
  serverId,
  agentId,
  waitItemId,
  scroll = true,
}: {
  serverId: string;
  agentId: string | null;
  waitItemId?: string;
  scroll?: boolean;
}): ReactElement {
  const { t } = useTranslation();
  const state = useAgentProgress({ serverId, agentId });
  let message: string | null = null;
  if (!agentId) message = t("progress.noAgent");
  else if (state.status === "update-host") message = t("progress.updateHost");
  else if (state.status === "error") message = state.message;
  else if (state.status !== "live") message = t("progress.loading");
  if (message || state.status !== "live") {
    return (
      <View style={styles.empty} testID="progress-view">
        <Text style={styles.muted}>{message}</Text>
      </View>
    );
  }
  const body = <ProgressBody progress={state.progress} waitItemId={waitItemId} />;
  if (!scroll) return body;
  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content} testID="progress-view">
      {body}
    </ScrollView>
  );
}

function ProgressBody({
  progress,
  waitItemId,
}: {
  progress: AgentProgress;
  waitItemId?: string;
}): ReactElement {
  const { t } = useTranslation();
  const { board, inferred } = progress;
  const ownWait = waitItemId
    ? inferred.waits.find((wait) => wait.itemId === waitItemId)
    : undefined;
  const otherWaits = inferred.waits.filter((wait) => wait.itemId !== waitItemId);
  const hasInferred =
    inferred.ledger !== null || inferred.coders.length > 0 || otherWaits.length > 0;
  return (
    <View style={styles.body} testID={waitItemId ? "progress-view-task" : "progress-view-body"}>
      {ownWait ? (
        <View style={styles.ownWait} testID="progress-own-wait">
          <Text style={styles.ownWaitText}>{describeWait(ownWait)}</Text>
        </View>
      ) : null}
      {board ? (
        <BoardSection board={board} earlier={progress.history.length} />
      ) : (
        <Text style={styles.muted} testID="progress-no-board">
          {hasInferred || ownWait ? t("progress.noBoard") : t("progress.nothing")}
        </Text>
      )}
      {hasInferred ? (
        <View style={styles.section} testID="progress-inferred">
          <Text style={styles.sectionLabel}>{t("progress.inferred")}</Text>
          {inferred.ledger ? <LedgerSection ledger={inferred.ledger} /> : null}
          {inferred.coders.length > 0 ? (
            <CodersSection coders={inferred.coders} sampledAt={inferred.sampledAt} />
          ) : null}
          {otherWaits.length > 0 ? <WaitsSection waits={otherWaits} /> : null}
        </View>
      ) : null}
    </View>
  );
}

function BoardSection({
  board,
  earlier,
}: {
  board: AgentProgressBoard;
  earlier: number;
}): ReactElement {
  const { t } = useTranslation();
  const done = board.items.filter((item) => item.status === "done").length;
  return (
    <View style={styles.section} testID="progress-board">
      <View style={styles.boardHeader}>
        <Text style={styles.boardTitle} numberOfLines={2}>
          {board.title ?? t("progress.title")}
        </Text>
        <Text style={styles.count} testID="progress-board-count">
          {done}/{board.items.length}
        </Text>
      </View>
      {board.items.map((item) => (
        <ItemRow key={item.id} item={item} />
      ))}
      {board.next.length > 0 ? (
        <View style={styles.next} testID="progress-next">
          <Text style={styles.fieldLabel}>{t("progress.next")}</Text>
          {board.next.map((step, index) => (
            <Text key={step} style={styles.fieldValue}>
              {`${index + 1}. ${step}`}
            </Text>
          ))}
        </View>
      ) : null}
      <Text style={styles.footer} testID="progress-updated">
        {t("progress.updatedBy", { time: formatTimeAgo(new Date(board.updatedAt)) })}
        {earlier > 0 ? ` · ${t("progress.earlier", { count: earlier })}` : ""}
      </Text>
    </View>
  );
}

function ItemRow({ item }: { item: AgentProgressItem }): ReactElement {
  const { t } = useTranslation();
  const status = itemStatus(item.status);
  return (
    <View style={styles.item} testID={`progress-item-${item.id}`}>
      <View style={styles.itemHeader}>
        <Text style={styles.itemLabel} numberOfLines={2}>
          {item.label}
        </Text>
        {item.progress ? (
          <Text style={styles.count} testID={`progress-item-${item.id}-count`}>
            {item.progress.current}/{item.progress.total}
          </Text>
        ) : null}
        <StatusChip status={status} />
      </View>
      {item.done ? <Field label={t("progress.columns.done")} value={item.done} /> : null}
      {item.doing ? <Field label={t("progress.columns.doing")} value={item.doing} /> : null}
      {item.waitingOn ? (
        <Field label={t("progress.columns.waitingOn")} value={item.waitingOn} />
      ) : null}
    </View>
  );
}

function Field({ label, value }: { label: string; value: string }): ReactElement {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <Text style={styles.fieldValue}>{value}</Text>
    </View>
  );
}

function chipStyle(status: AgentProgressItemStatus) {
  switch (status) {
    case "doing":
      return styles.chipDoing;
    case "waiting":
      return styles.chipWaiting;
    case "done":
      return styles.chipDone;
    case "blocked":
      return styles.chipBlocked;
    case "failed":
      return styles.chipFailed;
    default:
      return styles.chipTodo;
  }
}

function StatusChip({ status }: { status: AgentProgressItemStatus }): ReactElement {
  const { t } = useTranslation();
  return (
    <View style={[styles.chip, chipStyle(status)]} testID={`progress-chip-${status}`}>
      <Text style={styles.chipText}>{t(`progress.status.${status}`)}</Text>
    </View>
  );
}

function LedgerSection({
  ledger,
}: {
  ledger: NonNullable<AgentProgress["inferred"]["ledger"]>;
}): ReactElement {
  const { t } = useTranslation();
  return (
    <View style={styles.group} testID="progress-ledger">
      <Text style={styles.groupTitle}>{t("progress.ledger.title")}</Text>
      {ledger.goal ? <Field label={t("progress.ledger.goal")} value={ledger.goal} /> : null}
      {ledger.openItems.length > 0 ? (
        <Field label={t("progress.ledger.open")} value={ledger.openItems.join(" · ")} />
      ) : null}
      {ledger.nextStep ? <Field label={t("progress.ledger.next")} value={ledger.nextStep} /> : null}
    </View>
  );
}

function CodersSection({
  coders,
  sampledAt,
}: {
  coders: readonly AgentProgressCoder[];
  sampledAt: string | null;
}): ReactElement {
  const { t } = useTranslation();
  return (
    <View style={styles.group} testID="progress-coders">
      <Text style={styles.groupTitle}>{t("progress.coders.title")}</Text>
      {coders.map((coder) => (
        <CoderRow key={coder.id} coder={coder} />
      ))}
      {sampledAt ? (
        <Text style={styles.footer}>
          {t("progress.coders.sampled", { time: formatTimeAgo(new Date(sampledAt)) })}
        </Text>
      ) : null}
    </View>
  );
}

function coderStateText(coder: AgentProgressCoder, t: ReturnType<typeof useTranslation>["t"]) {
  if (coder.state === "running") return t("progress.coders.running");
  if (coder.state === "exited") {
    return coder.exitCode === null
      ? t("progress.coders.exited")
      : t("progress.coders.exitedCode", { code: coder.exitCode });
  }
  return t("progress.coders.unknown");
}

function CoderRow({ coder }: { coder: AgentProgressCoder }): ReactElement {
  const { t } = useTranslation();
  const where = [
    coder.workdir,
    coder.branch && coder.branch !== coder.workdir ? coder.branch : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const failed = coder.state === "exited" && coder.exitCode !== null && coder.exitCode !== 0;
  return (
    <View style={styles.item} testID={`progress-coder-${coder.label}`}>
      <View style={styles.itemHeader}>
        <Text style={styles.itemLabel} numberOfLines={1}>
          {coder.label}
        </Text>
        <View
          style={[
            styles.chip,
            coder.state === "running" && styles.chipDoing,
            coder.state === "exited" && (failed ? styles.chipFailed : styles.chipDone),
            coder.state !== "running" && coder.state !== "exited" && styles.chipTodo,
          ]}
        >
          <Text style={styles.chipText}>{coderStateText(coder, t)}</Text>
        </View>
      </View>
      <Text style={styles.meta} numberOfLines={1}>
        {[
          coder.detachedGroupId ? t("detached.tag") : null,
          coder.cli,
          where,
          t("progress.coders.started", {
            time: formatTimeAgo(new Date(coder.startedAt)),
          }),
        ]
          .filter(Boolean)
          .join(" · ")}
      </Text>
      {coder.lastLogLine ? (
        <Text style={styles.logLine} numberOfLines={2} testID="progress-coder-log">
          {coder.logFile ? `${coder.logFile}: ` : ""}
          {coder.lastLogLine}
        </Text>
      ) : null}
      {coder.commits.length > 0 ? (
        <View style={styles.commits} testID="progress-coder-commits">
          <Text style={styles.fieldLabel}>{t("progress.coders.commits")}</Text>
          {coder.commits.map((commit) => (
            <Text key={commit.sha} style={styles.commit} numberOfLines={1}>
              <Text style={styles.sha}>{commit.sha}</Text> {commit.subject}
            </Text>
          ))}
        </View>
      ) : null}
      {coder.commits.length === 0 && !coder.detachedGroupId ? (
        <Text style={styles.meta}>{t("progress.coders.noCommits")}</Text>
      ) : null}
    </View>
  );
}

function WaitsSection({ waits }: { waits: readonly AgentProgressWait[] }): ReactElement {
  const { t } = useTranslation();
  return (
    <View style={styles.group} testID="progress-waits">
      <Text style={styles.groupTitle}>{t("progress.waits.title")}</Text>
      {waits.map((wait) => (
        <View key={wait.itemId} style={styles.item} testID={`progress-wait-${wait.itemId}`}>
          <Text style={styles.itemLabel} numberOfLines={1}>
            {wait.label}
          </Text>
          <Text style={styles.fieldValue}>{describeWait(wait)}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  scroll: { flex: 1 },
  content: { padding: theme.spacing[3] },
  empty: { flex: 1, padding: theme.spacing[4] },
  body: { gap: theme.spacing[4] },
  section: { gap: theme.spacing[2] },
  sectionLabel: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.xs,
    fontWeight: "600",
    textTransform: "uppercase",
  },
  boardHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  boardTitle: {
    flex: 1,
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    fontWeight: "600",
  },
  count: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    fontVariant: ["tabular-nums"],
  },
  item: {
    gap: theme.spacing[1],
    paddingVertical: theme.spacing[2],
    paddingHorizontal: theme.spacing[3],
    borderRadius: theme.borderRadius.lg,
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  itemHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  itemLabel: {
    flex: 1,
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
    fontWeight: "500",
  },
  field: { flexDirection: "row", gap: theme.spacing[2] },
  fieldLabel: {
    minWidth: 72,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.xs,
  },
  fieldValue: {
    flex: 1,
    color: theme.colors.foreground,
    fontSize: theme.fontSize.xs,
  },
  next: { gap: theme.spacing[1] },
  footer: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.xs },
  muted: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm },
  group: { gap: theme.spacing[2] },
  groupTitle: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
    fontWeight: "600",
  },
  meta: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.xs },
  logLine: {
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.mono,
    fontSize: theme.fontSize.xs,
  },
  commits: { gap: 2 },
  commit: { color: theme.colors.foreground, fontSize: theme.fontSize.xs },
  sha: { color: theme.colors.foregroundMuted, fontFamily: theme.fontFamily.mono },
  ownWait: {
    padding: theme.spacing[3],
    borderRadius: theme.borderRadius.lg,
    backgroundColor: theme.colors.surface2,
  },
  ownWaitText: { color: theme.colors.foreground, fontSize: theme.fontSize.sm },
  chip: {
    paddingHorizontal: theme.spacing[2],
    paddingVertical: 2,
    borderRadius: theme.borderRadius.full,
    borderWidth: theme.borderWidth[1],
  },
  chipText: { color: theme.colors.foreground, fontSize: theme.fontSize.xs },
  chipTodo: { borderColor: theme.colors.border, backgroundColor: theme.colors.surface2 },
  chipDoing: {
    borderColor: theme.colors.palette.blue[500],
    backgroundColor: theme.colors.surface2,
  },
  chipWaiting: {
    borderColor: theme.colors.palette.amber[500],
    backgroundColor: theme.colors.surface2,
  },
  chipDone: {
    borderColor: theme.colors.palette.green[500],
    backgroundColor: theme.colors.surface2,
  },
  chipBlocked: {
    borderColor: theme.colors.palette.amber[500],
    backgroundColor: theme.colors.surface3,
  },
  chipFailed: {
    borderColor: theme.colors.palette.red[500],
    backgroundColor: theme.colors.surface2,
  },
}));
