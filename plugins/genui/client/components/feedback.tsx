// Comments, inline edits and "Other…" boxes. None of them sends anything: each
// writes one entry into the chat's reply queue, which the next Send carries.
import { Icon } from "@jagentdesk/plugin/client/react-native";
import React, { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text, TextInput } from "../typography";
import { commentText, editText } from "../../shared/logic/reply";
import { optionalText, type Props } from "../../shared/logic/values";
import { usePersistedState, useUiRuntime } from "../runtime";

type Fields = Readonly<Record<string, string>>;

interface ItemNote {
  readonly comment?: string;
  readonly edits?: Fields;
}

type Notes = Readonly<Record<string, ItemNote>>;

function acceptNotes(stored: unknown): Notes | null {
  return typeof stored === "object" && stored !== null && !Array.isArray(stored) ? (stored as Notes) : null;
}

/**
 * 正在编写、尚未保存的评论或编辑草稿。
 * 草稿放在 useItemFeedback 这一层，而不是行内组件自己的 state 里：Table 的横向
 * ScrollView 会在 Android 溢出状态变化时按 key 重建（persistentScrollbar 必须在
 * 创建视图时开启），状态挂在滚动容器之上的 hook 里才能熬过重建，不丢用户正在写的内容。
 */
type Draft = { readonly mode: "comment"; readonly text: string } | { readonly mode: "edit"; readonly edits: Fields };

const NO_DRAFTS: Readonly<Record<number, Draft>> = {};

/**
 * Per-item comments and edits for a list component. `fields` gives an item's
 * text with the user's edits applied; `controls` renders its Comment and Edit
 * actions. With neither option on, both are no-ops.
 */
export function useItemFeedback(scope: string, options: { comments: boolean; editable: boolean }) {
  const [notes, setNotes] = usePersistedState<Notes>(`feedback:${scope}`, {}, acceptNotes);
  // 草稿和产生它的 scope 绑在一起：表格的 rows 随状态换成另一组行时（scope 变了），
  // 旧行的草稿不能沿用到新行上；而同一组数据下 ScrollView 按 key 重建时 scope 不变，草稿照常保留。
  const [draftState, setDraftState] = useState<{ scope: string; items: Readonly<Record<number, Draft>> }>(() => ({
    scope,
    items: NO_DRAFTS,
  }));
  const drafts = draftState.scope === scope ? draftState.items : NO_DRAFTS;
  const { setQueued } = useUiRuntime();

  const update = (index: number, label: string, original: Fields, note: ItemNote) => {
    setNotes((previous) => ({ ...previous, [index]: note }));
    setQueued(`${scope}:${index}:comment`, note.comment ? commentText(label, note.comment) : null);
    setQueued(`${scope}:${index}:edit`, note.edits ? editText(label, original, note.edits) : null);
  };

  // 某个条目保存或取消时只清掉它自己的草稿，其它条目正在写的内容不受影响。
  const setDraft = (index: number, next: Draft | null) => {
    setDraftState((previous) => {
      const current = previous.scope === scope ? previous.items : NO_DRAFTS;
      if (next === null) {
        if (!(index in current)) return previous;
        const rest = { ...current };
        delete rest[index];
        return { scope, items: rest };
      }
      return { scope, items: { ...current, [index]: next } };
    });
  };

  return {
    fields<T extends Fields>(index: number, original: T): T {
      return { ...original, ...(notes[index]?.edits ?? {}) };
    },
    controls(index: number, label: string, original: Fields, leading?: React.ReactNode): React.ReactNode {
      if (!options.comments && !options.editable) return leading ?? null;
      return (
        <ItemFeedback
          note={notes[index] ?? {}}
          draft={drafts[index]}
          original={original}
          comments={options.comments}
          editable={options.editable}
          leading={leading}
          onDraftChange={(next) => setDraft(index, next)}
          onChange={(note) => update(index, label, original, note)}
        />
      );
    },
  };
}

function ItemFeedback({
  note,
  draft,
  original,
  comments,
  editable,
  leading,
  onDraftChange,
  onChange,
}: {
  note: ItemNote;
  /** 当前打开的编辑器及草稿；由 useItemFeedback 保管，所在子树重建也不丢。 */
  draft?: Draft;
  original: Fields;
  comments: boolean;
  editable: boolean;
  /** Shown first in the item's action row, as Findings' "Fix this". */
  leading?: React.ReactNode;
  onDraftChange(next: Draft | null): void;
  onChange(note: ItemNote): void;
}) {
  const { theme, answer, superseded } = useUiRuntime();
  const open = !answer && !superseded;
  const edited = note.edits !== undefined && Object.keys(original).some((field) => (note.edits?.[field] ?? original[field]) !== original[field]);

  if (draft?.mode === "comment") {
    return (
      <Editor
        fields={{ comment: draft.text }}
        multiline
        placeholder="Comment"
        onChange={(next) => onDraftChange({ mode: "comment", text: next.comment ?? "" })}
        onCancel={() => onDraftChange(null)}
        onSave={() => {
          const comment = draft.text.trim();
          onChange({ ...note, comment: comment === "" ? undefined : comment });
          onDraftChange(null);
        }}
      />
    );
  }
  if (draft?.mode === "edit") {
    return (
      <Editor
        fields={draft.edits}
        onChange={(edits) => onDraftChange({ mode: "edit", edits })}
        onCancel={() => onDraftChange(null)}
        onSave={() => {
          onChange({ ...note, edits: draft.edits });
          onDraftChange(null);
        }}
      />
    );
  }

  const startComment = () => {
    onDraftChange({ mode: "comment", text: note.comment ?? "" });
  };
  return (
    <View style={{ gap: 6 }}>
      {note.comment ? (
        <View style={{ flexDirection: "row", gap: 6, alignItems: "flex-start" }}>
          <View style={{ paddingTop: 2 }}>
            <Icon name="MessageSquare" size={12} color={theme.colors.foregroundMuted} />
          </View>
          <Pressable disabled={!open} onPress={startComment} style={{ flex: 1 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>{note.comment}</Text>
          </Pressable>
          {open ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Remove comment" onPress={() => onChange({ ...note, comment: undefined })}>
              <Icon name="Trash2" size={12} color={theme.colors.foregroundMuted} />
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {open ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
          {leading}
          {comments && !note.comment ? <QuietAction icon="MessageSquare" label="Comment" onPress={startComment} /> : null}
          {editable ? (
            <QuietAction
              icon="Edit"
              label="Edit"
              onPress={() => {
                onDraftChange({ mode: "edit", edits: { ...original, ...(note.edits ?? {}) } });
              }}
            />
          ) : null}
          {editable && edited ? <QuietAction label="Undo edit" onPress={() => onChange({ ...note, edits: undefined })} /> : null}
        </View>
      ) : (
        leading
      )}
    </View>
  );
}

function QuietAction({ icon, label, onPress }: { icon?: string; label: string; onPress(): void }) {
  const { theme } = useUiRuntime();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      {icon ? <Icon name={icon} size={12} color={theme.colors.foregroundMuted} /> : null}
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{label}</Text>
    </Pressable>
  );
}

/** One text box per field, with Save and Cancel. */
function Editor({
  fields,
  multiline = false,
  placeholder,
  onChange,
  onSave,
  onCancel,
}: {
  fields: Fields;
  multiline?: boolean;
  placeholder?: string;
  onChange(fields: Fields): void;
  onSave(): void;
  onCancel(): void;
}) {
  const { theme } = useUiRuntime();
  const many = Object.keys(fields).length > 1;
  return (
    <View style={{ gap: 6 }}>
      {Object.entries(fields).map(([field, value]) => (
        <TextInput
          key={field}
          value={value}
          multiline={multiline || field === "detail"}
          autoFocus={!many}
          placeholder={placeholder ?? field}
          placeholderTextColor={theme.colors.foregroundMuted}
          onChangeText={(next) => onChange({ ...fields, [field]: next })}
          style={{
            borderRadius: 6,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: theme.colors.border,
            backgroundColor: theme.colors.surface1,
            color: theme.colors.foreground,
            paddingHorizontal: 8,
            paddingVertical: 6,
            fontSize: 12.5,
            minHeight: multiline || field === "detail" ? 56 : undefined,
          }}
        />
      ))}
      <View style={{ flexDirection: "row", gap: 8 }}>
        <SmallButton label="Save" primary onPress={onSave} />
        <SmallButton label="Cancel" onPress={onCancel} />
      </View>
    </View>
  );
}

function SmallButton({ label, primary = false, onPress }: { label: string; primary?: boolean; onPress(): void }) {
  const { theme } = useUiRuntime();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={{
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 6,
        backgroundColor: primary ? theme.colors.accent : theme.colors.surface2,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: primary ? theme.colors.accent : theme.colors.border,
      }}
    >
      <Text style={{ color: primary ? theme.colors.accentForeground : theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
        {label}
      </Text>
    </Pressable>
  );
}

/** "Other…": free-form feedback the agent did not offer a button for. */
export function Other({ props }: { props: Props }) {
  const { theme, run, setQueued, queued: queuedText, answer, superseded } = useUiRuntime();
  const label = optionalText(props.label) ?? "Other…";
  const placeholder = optionalText(props.placeholder) ?? "Tell the agent something else";
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const id = `other:${label}`;
  const queued = queuedText(id);

  if (answer || superseded) return null;

  // Open or queued, the box takes the whole line of its button group.
  if (queued !== null && !open) {
    return (
      <View style={{ width: "100%", flexDirection: "row", gap: 8, alignItems: "flex-start" }}>
        <View style={{ paddingTop: 2 }}>
          <Icon name="MessageSquare" size={12} color={theme.colors.foregroundMuted} />
        </View>
        <Text style={{ color: theme.colors.foreground, fontSize: 12.5, flex: 1 }}>{queued}</Text>
        <QuietAction
          label="Edit"
          onPress={() => {
            setDraft(queued);
            setOpen(true);
          }}
        />
        <QuietAction label="Remove" onPress={() => setQueued(id, null)} />
      </View>
    );
  }

  if (!open) {
    return (
      <Pressable
        accessibilityRole="button"
        onPress={() => setOpen(true)}
        style={{
          alignSelf: "flex-start",
          paddingHorizontal: 12,
          paddingVertical: 7,
          borderRadius: 8,
          backgroundColor: theme.colors.surface2,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: theme.colors.border,
        }}
      >
        <Text style={{ color: theme.colors.foreground, fontSize: 12.5, fontWeight: "600" }}>{label}</Text>
      </Pressable>
    );
  }

  const text = draft.trim();
  return (
    <View style={{ width: "100%", gap: 6 }}>
      <TextInput
        value={draft}
        multiline
        autoFocus
        placeholder={placeholder}
        placeholderTextColor={theme.colors.foregroundMuted}
        onChangeText={setDraft}
        style={{
          borderRadius: 8,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface1,
          color: theme.colors.foreground,
          paddingHorizontal: 10,
          paddingVertical: 8,
          fontSize: 13,
          minHeight: 64,
        }}
      />
      <View style={{ flexDirection: "row", gap: 8 }}>
        <SmallButton
          label="Send"
          primary
          onPress={() => {
            if (text === "") return;
            setQueued(id, null);
            setOpen(false);
            void run([{ kind: "action", type: "send", text }]);
          }}
        />
        <SmallButton
          label="Add to reply"
          onPress={() => {
            setQueued(id, text === "" ? null : text);
            setOpen(false);
          }}
        />
        <SmallButton label="Cancel" onPress={() => setOpen(false)} />
      </View>
    </View>
  );
}
