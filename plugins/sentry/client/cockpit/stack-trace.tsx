import { useCallback, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronRight } from "lucide-react-native";
import {
  CODE_SURFACE_DATASET,
  type Theme,
} from "../../../../packages/app/src/plugins/builtin/host-api";
import { defaultExpandedFrame, frameLocation, frameRows, keyed, type FrameRow } from "./model";
import type { ExceptionValue, StackFrame } from "./types";
import { A11Y_COLLAPSED, A11Y_EXPANDED, KeyValueTable, PillToggle, Tag } from "./ui";

const mutedIcon = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const ThemedDown = withUnistyles(ChevronDown);
const ThemedRight = withUnistyles(ChevronRight);

type StackView = "app" | "full";

/** All exceptions of an event (chained exceptions newest first), Sentry's "Stack Trace" section. */
export function StackTraceSection({ exceptions }: { exceptions: readonly ExceptionValue[] }) {
  const { t } = useTranslation();
  const [view, setView] = useState<StackView>("app");
  const [newestFirst, setNewestFirst] = useState(true);
  const toggleOrder = useCallback(() => setNewestFirst((value) => !value), []);
  const options = useMemo(
    () => [
      { key: "app" as const, label: t("sentryCockpit.stack.appFrames") },
      { key: "full" as const, label: t("sentryCockpit.stack.fullStack") },
    ],
    [t],
  );
  const ordered = useMemo(
    () => keyed(exceptions.toReversed(), (exception) => exception.type ?? "exception"),
    [exceptions],
  );
  return (
    <View style={styles.root} testID="sentry-stack-trace">
      <View style={styles.toolbar}>
        <PillToggle
          options={options}
          value={view}
          onChange={setView}
          testPrefix="sentry-stack-view"
        />
        <Pressable
          onPress={toggleOrder}
          style={styles.orderButton}
          accessibilityRole="button"
          testID="sentry-stack-order"
        >
          <Text style={styles.orderText}>
            {newestFirst
              ? t("sentryCockpit.stack.newestFirst")
              : t("sentryCockpit.stack.oldestFirst")}
          </Text>
        </Pressable>
      </View>
      {ordered.map(({ item: exception, key, index }) => (
        <ExceptionBlock
          key={key}
          exception={exception}
          fullStack={view === "full"}
          newestFirst={newestFirst}
          chained={index > 0}
        />
      ))}
    </View>
  );
}

function ExceptionBlock({
  exception,
  fullStack,
  newestFirst,
  chained,
}: {
  exception: ExceptionValue;
  fullStack: boolean;
  newestFirst: boolean;
  chained: boolean;
}) {
  const { t } = useTranslation();
  const [expandedAll, setExpandedAll] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<number>>(() => {
    const first = defaultExpandedFrame(exception);
    return new Set(first === null ? [] : [first]);
  });
  const rows = useMemo(
    () => frameRows(exception, fullStack || expandedAll, newestFirst),
    [exception, expandedAll, fullStack, newestFirst],
  );
  const toggleFrame = useCallback((index: number) => {
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }, []);
  const showAll = useCallback(() => setExpandedAll(true), []);
  const mechanism = exception.mechanism;
  return (
    <View style={styles.exception} testID="sentry-exception">
      {chained ? <Text style={styles.chained}>{t("sentryCockpit.stack.causedBy")}</Text> : null}
      <Text style={styles.excType} selectable>
        {exception.type ?? t("sentryCockpit.stack.exception")}
      </Text>
      {exception.value ? (
        <Text style={styles.excValue} selectable>
          {exception.value}
        </Text>
      ) : null}
      {mechanism ? (
        <View style={styles.mechanism}>
          <Tag label={t("sentryCockpit.stack.mechanism", { type: mechanism.type ?? "generic" })} />
          {mechanism.handled === false ? (
            <Tag label={t("sentryCockpit.stack.handledNo")} color="#F55459" />
          ) : null}
          {mechanism.handled === true ? <Tag label={t("sentryCockpit.stack.handledYes")} /> : null}
        </View>
      ) : null}
      <View style={styles.frames}>
        {rows.length === 0 ? (
          <Text style={styles.noFrames}>{t("sentryCockpit.stack.noFrames")}</Text>
        ) : null}
        {rows.map((row) => (
          <FrameRowView
            key={rowKey(row)}
            row={row}
            open={row.kind === "frame" && open.has(row.index)}
            onToggle={toggleFrame}
            onShowAll={showAll}
          />
        ))}
        {exception.framesOmitted > 0 ? (
          <Text style={styles.omitted}>
            {t("sentryCockpit.stack.omitted", { count: exception.framesOmitted })}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

function rowKey(row: FrameRow): string {
  return row.kind === "frame" ? `f-${row.index}` : `c-${row.firstIndex}`;
}

function FrameRowView({
  row,
  open,
  onToggle,
  onShowAll,
}: {
  row: FrameRow;
  open: boolean;
  onToggle: (index: number) => void;
  onShowAll: () => void;
}) {
  const { t } = useTranslation();
  const index = row.kind === "frame" ? row.index : -1;
  const toggle = useCallback(() => onToggle(index), [index, onToggle]);
  if (row.kind === "collapsed") {
    return (
      <Pressable
        onPress={onShowAll}
        style={styles.collapsed}
        accessibilityRole="button"
        testID="sentry-frames-collapsed"
      >
        <Text style={styles.collapsedText}>
          {t("sentryCockpit.stack.moreFrames", { count: row.count })}
        </Text>
      </Pressable>
    );
  }
  const frame = row.frame;
  const hasDetail = frame.context.length > 0 || (frame.vars && Object.keys(frame.vars).length > 0);
  return (
    <View
      style={[styles.frame, frame.inApp ? styles.frameApp : styles.frameSystem]}
      testID={`sentry-frame-${row.index}`}
    >
      <Pressable
        onPress={hasDetail ? toggle : undefined}
        style={styles.frameHead}
        accessibilityRole="button"
        accessibilityState={open ? A11Y_EXPANDED : A11Y_COLLAPSED}
        dataSet={CODE_SURFACE_DATASET}
      >
        <FrameTitle frame={frame} />
        <View style={styles.frameTags}>
          {frame.inApp ? <Tag label={t("sentryCockpit.stack.inApp")} color="#7553FF" /> : null}
          {hasDetail && open ? <ThemedDown size={14} uniProps={mutedIcon} /> : null}
          {hasDetail && !open ? <ThemedRight size={14} uniProps={mutedIcon} /> : null}
        </View>
      </Pressable>
      {open && hasDetail ? <FrameContext frame={frame} /> : null}
    </View>
  );
}

function FrameTitle({ frame }: { frame: StackFrame }) {
  const { t } = useTranslation();
  const line =
    frame.lineNo !== null
      ? `${frame.lineNo}${frame.colNo !== null ? `:${frame.colNo}` : ""}`
      : null;
  return (
    <Text style={styles.frameTitle} numberOfLines={2} selectable>
      <Text style={frame.inApp ? styles.fileApp : styles.fileSystem}>{frameLocation(frame)}</Text>
      {frame.function ? (
        <>
          <Text style={styles.frameWord}>{` ${t("sentryCockpit.stack.in")} `}</Text>
          <Text style={styles.func}>{frame.function}</Text>
        </>
      ) : null}
      {line ? (
        <>
          <Text style={styles.frameWord}>{` ${t("sentryCockpit.stack.atLine")} `}</Text>
          <Text style={styles.lineNo}>{line}</Text>
        </>
      ) : null}
    </Text>
  );
}

function FrameContext({ frame }: { frame: StackFrame }) {
  const { t } = useTranslation();
  const vars = useMemo(
    () => (frame.vars ? (Object.entries(frame.vars) as [string, string][]) : []),
    [frame.vars],
  );
  return (
    <View style={styles.context}>
      {frame.context.length > 0 ? (
        <View style={styles.code} dataSet={CODE_SURFACE_DATASET} testID="sentry-frame-context">
          {frame.context.map(([lineNo, code]) => {
            const active = lineNo === frame.lineNo;
            return (
              <View key={lineNo} style={[styles.codeLine, active ? styles.codeLineActive : null]}>
                <Text style={[styles.codeNo, active ? styles.codeNoActive : null]}>{lineNo}</Text>
                <Text style={styles.codeText} selectable>
                  {code.length > 0 ? code : " "}
                </Text>
              </View>
            );
          })}
        </View>
      ) : null}
      {vars.length > 0 ? (
        <View style={styles.vars}>
          <Text style={styles.varsTitle}>{t("sentryCockpit.stack.variables")}</Text>
          <KeyValueTable entries={vars} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme: Theme) => ({
  root: { gap: theme.spacing[3] },
  toolbar: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2], flexWrap: "wrap" },
  orderButton: {
    height: 28,
    paddingHorizontal: 10,
    justifyContent: "center",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  orderText: { fontSize: 13, color: theme.colors.foregroundMuted },
  exception: { gap: 6 },
  chained: { fontSize: 12, color: theme.colors.foregroundMuted, fontStyle: "italic" },
  excType: { fontSize: 15, fontWeight: theme.fontWeight.semibold, color: theme.colors.foreground },
  excValue: { fontSize: 14, color: theme.colors.foreground },
  mechanism: { flexDirection: "row", gap: 6, flexWrap: "wrap", marginBottom: 4 },
  frames: {
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: 8,
    overflow: "hidden",
    backgroundColor: theme.colors.surface1,
  },
  noFrames: { padding: theme.spacing[3], fontSize: 13, color: theme.colors.foregroundMuted },
  frame: { borderBottomWidth: 1, borderBottomColor: theme.colors.border },
  frameApp: { backgroundColor: theme.colors.surface1 },
  frameSystem: { backgroundColor: theme.colors.surface2 },
  frameHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    minHeight: 34,
    paddingHorizontal: theme.spacing[3],
    paddingVertical: 6,
  },
  frameTitle: {
    flex: 1,
    fontSize: 13,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foreground,
  },
  fileApp: { fontWeight: theme.fontWeight.semibold, color: theme.colors.foreground },
  fileSystem: { color: theme.colors.foregroundMuted },
  frameWord: { color: theme.colors.foregroundMuted },
  func: { color: theme.colors.foreground },
  lineNo: { color: theme.colors.foreground },
  frameTags: { flexDirection: "row", alignItems: "center", gap: 6 },
  collapsed: {
    paddingHorizontal: theme.spacing[3],
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
    backgroundColor: theme.colors.surface2,
  },
  collapsedText: { fontSize: 12, color: theme.colors.foregroundMuted },
  omitted: { padding: theme.spacing[2], fontSize: 12, color: theme.colors.foregroundMuted },
  context: { paddingBottom: theme.spacing[2], gap: theme.spacing[2] },
  code: { backgroundColor: theme.colors.surface2, paddingVertical: 4 },
  codeLine: { flexDirection: "row", paddingHorizontal: theme.spacing[3], minHeight: 20 },
  codeLineActive: { backgroundColor: "rgba(117, 83, 255, 0.16)" },
  codeNo: {
    width: 44,
    fontSize: 12,
    lineHeight: 20,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foregroundExtraMuted,
    textAlign: "right",
    paddingRight: 12,
  },
  codeNoActive: { color: theme.colors.foreground },
  codeText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 20,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foreground,
  },
  vars: { paddingHorizontal: theme.spacing[3], gap: 4 },
  varsTitle: {
    fontSize: 12,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foregroundMuted,
  },
}));
