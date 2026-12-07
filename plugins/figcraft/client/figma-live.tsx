import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import type {
  FigcraftFigmaComment,
  FigcraftFigmaPresence,
  FigcraftFigmaViewer,
} from "@jagentdesk/protocol/figcraft/rpc-schemas";
import {
  Button,
  SegmentedControl,
  formatTimeAgo,
  useHostRuntimeClient,
  type Theme,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { errorText } from "./data";
import type { EditorHandle } from "./editor-frame";
import {
  avatarRow,
  bridgeParams,
  clientId,
  commentThreads,
  initialsOf,
  onOpenPage,
  readBridgeAnswer,
  unreadCount,
  type BridgeAnswer,
  type CommentThread,
} from "./presence";

// Spec 48.2e on an open Figma file: who is viewing (avatar row, page each is on), following one of
// them, their cursors and selections drawn by FigCraft (`collab.bridge`), and the Comments tab with
// pins. Presence comes from the daemon's listening sync connection; comments from the web sign-in.
// Nothing here runs while nothing changes: the bridge is called only when what it shows changed,
// and asked about a stop or a pin click only after a click, key or wheel in the editor (48.2a F4).

/** The daemon drops a presence watch 90 s after the last renewal. */
const WATCH_RENEW_MS = 30_000;
const COMMENTS_REFRESH_MS = 60_000;
/** After input in the editor, while following or showing pins: ask about a stop or a pin click. */
const BRIDGE_AFTER_INPUT_MS = 150;
/** Right after following starts (a page may still be fitting its view), a stop is not yours. */
const FOLLOW_SETTLE_MS = 2000;
const PIN_COLOR = "#7b61ff";

export function useFigmaPresence(serverId: string, path: string, enabled: boolean) {
  const client = useHostRuntimeClient(serverId);
  const [presence, setPresence] = useState<FigcraftFigmaPresence | null>(null);
  useEffect(() => {
    setPresence(null);
    if (!client || !enabled) return undefined;
    const off = client.on("figcraft.figma.presence", (message) => {
      if (message.payload.path === path) setPresence(message.payload);
    });
    const watch = () =>
      void client
        .figcraft("figcraft.figma.presence.watch.request", { path })
        .then((payload) => {
          if (payload.presence) setPresence(payload.presence);
          else if (payload.error)
            setPresence({ path, state: "unavailable", viewers: [], error: payload.error });
          return payload;
        })
        .catch(() => undefined);
    watch();
    const timer = setInterval(watch, WATCH_RENEW_MS);
    return () => {
      off();
      clearInterval(timer);
      void client
        .figcraft("figcraft.figma.presence.unwatch.request", { path })
        .catch(() => undefined);
    };
  }, [client, enabled, path]);
  return presence;
}

export interface NewCommentInput {
  message: string;
  parentId?: string;
  pageId?: string | null;
  x?: number;
  y?: number;
  nodePath?: [string, number][] | null;
  offsetX?: number;
  offsetY?: number;
}

export function useFigmaComments(serverId: string, path: string, enabled: boolean) {
  const client = useHostRuntimeClient(serverId);
  const [comments, setComments] = useState<FigcraftFigmaComment[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    if (!client || !enabled) return;
    const payload = await client
      .figcraft("figcraft.figma.comments.list.request", { path })
      .catch((failure: unknown) => ({ comments: [], error: errorText(failure) }));
    if (payload.error) setError(payload.error);
    else {
      setError(null);
      setComments(payload.comments);
    }
  }, [client, enabled, path]);
  useEffect(() => {
    void reload();
    if (!enabled) return undefined;
    const timer = setInterval(() => void reload(), COMMENTS_REFRESH_MS);
    return () => clearInterval(timer);
  }, [enabled, reload]);
  const add = useCallback(
    async (input: NewCommentInput) => {
      if (!client) return "offline";
      const payload = await client.figcraft("figcraft.figma.comments.add.request", {
        path,
        ...input,
      });
      if (payload.error) return payload.error;
      await reload();
      return null;
    },
    [client, path, reload],
  );
  const resolve = useCallback(
    async (commentId: string, resolved: boolean) => {
      if (!client) return "offline";
      const payload = await client.figcraft("figcraft.figma.comments.resolve.request", {
        path,
        commentId,
        resolved,
      });
      if (payload.error) return payload.error;
      await reload();
      return null;
    },
    [client, path, reload],
  );
  return { comments, error, reload, add, resolve };
}

// ── the bridge to FigCraft ──────────────────────────────────────────────

async function bridgeCall(editor: EditorHandle, params: unknown): Promise<BridgeAnswer | null> {
  return readBridgeAnswer(await editor.execute("collab.bridge", params).catch(() => null));
}

/**
 * Keeps FigCraft's picture of the people and pins on the open page current, follows someone
 * (opening their page first), and hears about a pin clicked on the canvas.
 */
export function usePresenceBridge(input: {
  editor: EditorHandle | null;
  viewers: FigcraftFigmaViewer[];
  threads: CommentThread[];
  showPins: boolean;
  showResolved: boolean;
  activeThread: string | null;
  following: string | null;
  onStopFollowing: () => void;
  onPinClicked: (id: string) => void;
  focusRequest: { id: string; seq: number } | null;
}) {
  const { editor, following } = input;
  const lastJson = useRef<string>("");
  const lastEditor = useRef<EditorHandle | null>(null);
  const followedOn = useRef<string | null>(null);
  const opening = useRef(false);
  const callbacks = useRef({ stop: input.onStopFollowing, clicked: input.onPinClicked });
  callbacks.current = { stop: input.onStopFollowing, clicked: input.onPinClicked };
  const params = useMemo(
    () =>
      bridgeParams({
        viewers: input.viewers,
        openPage: editor?.page ?? null,
        threads: input.showPins ? input.threads : [],
        showResolved: input.showResolved,
        activeThread: input.activeThread,
        pinColor: PIN_COLOR,
      }),
    [editor, input.viewers, input.threads, input.showPins, input.showResolved, input.activeThread],
  );
  const followed = following ? input.viewers.find((viewer) => viewer.id === following) : undefined;

  const followedAt = useRef(0);
  const handle = useCallback((answer: BridgeAnswer | null) => {
    if (!answer) return;
    if (answer.clicked) callbacks.current.clicked(answer.clicked);
    if (!followedOn.current || answer.follow !== null || opening.current) return;
    // A page just opened fits its view in its first frames, which FigCraft reads as "you moved":
    // follow again once, right away. Later, a stop is yours (you panned or zoomed, or Escape).
    const client = Number(followedOn.current.split("@")[0]);
    const editorNow = lastEditor.current;
    if (Date.now() - followedAt.current < FOLLOW_SETTLE_MS && editorNow) {
      followedAt.current = 0;
      void editorNow.execute("collab.follow", { client }).catch(() => null);
      return;
    }
    followedOn.current = null;
    callbacks.current.stop();
  }, []);

  // What the editor shows, sent only when it changed (or a page's document was opened).
  useEffect(() => {
    if (!editor) return;
    if (lastEditor.current !== editor) {
      lastEditor.current = editor;
      lastJson.current = "";
      followedOn.current = null;
    }
    const json = JSON.stringify(params);
    if (json === lastJson.current) return;
    const empty = params.peers.length === 0 && params.pins.length === 0;
    // Nobody and no pin: no bridged session at all (one is ended when it empties).
    if (empty && !lastJson.current) return;
    lastJson.current = empty ? "" : json;
    void bridgeCall(editor, empty ? { off: true } : params).then(handle);
  }, [editor, handle, params]);

  // Follow: open their page, then follow them there; again when they change page.
  useEffect(() => {
    if (!editor || !following) {
      if (editor && followedOn.current) void editor.execute("collab.follow", {}).catch(() => null);
      followedOn.current = null;
      return;
    }
    if (!followed) {
      callbacks.current.stop();
      return;
    }
    const client = clientId(followed);
    if (client === null) return;
    if (!onOpenPage(followed, editor.page) && followed.pageName) {
      if (opening.current) return;
      opening.current = true;
      void editor
        .openPage(followed.pageName)
        .then((ok) => {
          if (!ok) callbacks.current.stop();
          return ok;
        })
        .finally(() => {
          opening.current = false;
        });
      return;
    }
    const key = `${client}@${editor.page ?? ""}`;
    if (followedOn.current === key) return;
    followedOn.current = key;
    followedAt.current = Date.now();
    // The bridge has their viewport by now (the effect above ran first in this render).
    void editor
      .execute("collab.follow", { client })
      .then(() => bridgeCall(editor, {}))
      .then(handle)
      .catch(() => {
        followedOn.current = null;
        callbacks.current.stop();
      });
  }, [editor, followed, following, handle]);

  // Go to a thread's pin.
  const focusSeq = useRef(0);
  useEffect(() => {
    const request = input.focusRequest;
    if (!editor || !request || request.seq === focusSeq.current) return;
    if (!params.pins.some((pin) => pin.id === request.id)) return;
    focusSeq.current = request.seq;
    void bridgeCall(editor, { focus: request.id }).then(handle);
  }, [editor, handle, input.focusRequest, params.pins]);

  // Asked about a stop or a pin click only after input in the editor, never on a timer: an idle
  // editor is never woken by presence (spec 48.2a F4).
  const listening = Boolean(editor && (following || (input.showPins && params.pins.length > 0)));
  useEffect(() => {
    if (!listening || !editor) return undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = editor.onInput(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void bridgeCall(editor, {}).then(handle), BRIDGE_AFTER_INPUT_MS);
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, [editor, handle, listening]);
}

// ── avatars and the follow banner ───────────────────────────────────────

export function PresenceAvatars({
  viewers,
  openPage,
  following,
  onFollow,
}: {
  viewers: FigcraftFigmaViewer[];
  openPage: string | null;
  following: string | null;
  onFollow: (id: string | null) => void;
}) {
  const { t } = useTranslation();
  const [listOpen, setListOpen] = useState(false);
  const row = avatarRow(viewers);
  const toggleList = useCallback(() => setListOpen((open) => !open), []);
  const pickFromList = useCallback(
    (id: string | null) => {
      setListOpen(false);
      onFollow(id);
    },
    [onFollow],
  );
  if (viewers.length === 0) return null;
  const where = (viewer: FigcraftFigmaViewer) =>
    viewer.pageName && viewer.pageName !== openPage
      ? t("figcraft.presence.viewing", { page: viewer.pageName })
      : t("figcraft.presence.viewingHere");
  return (
    <View style={styles.avatars} testID="figcraft-presence">
      {row.shown.map((viewer, index) => (
        <AvatarButton
          key={viewer.id}
          viewer={viewer}
          index={index}
          active={following === viewer.id}
          label={`${viewer.name} · ${where(viewer)}`}
          onPress={onFollow}
        />
      ))}
      {row.more > 0 ? (
        <Pressable
          onPress={toggleList}
          style={[styles.avatar, styles.moreAvatar, { marginLeft: -6 }]}
          accessibilityLabel={t("figcraft.presence.people")}
          testID="figcraft-presence-more"
        >
          <Text style={styles.moreText}>{t("figcraft.presence.more", { count: row.more })}</Text>
        </Pressable>
      ) : null}
      <Pressable
        onPress={toggleList}
        style={styles.chevron}
        accessibilityLabel={t("figcraft.presence.people")}
        testID="figcraft-presence-list-toggle"
      >
        <Text style={styles.chevronText}>⌄</Text>
      </Pressable>
      {listOpen ? (
        <View style={styles.peopleList} testID="figcraft-presence-list">
          <Text style={styles.listTitle}>{t("figcraft.presence.people")}</Text>
          {[...row.shown, ...viewers.filter((viewer) => !row.shown.includes(viewer))].map(
            (viewer) => (
              <PersonRow
                key={viewer.id}
                viewer={viewer}
                where={where(viewer)}
                following={following === viewer.id}
                onPress={pickFromList}
              />
            ),
          )}
        </View>
      ) : null}
    </View>
  );
}

function AvatarButton({
  viewer,
  index,
  active,
  label,
  onPress,
}: {
  viewer: FigcraftFigmaViewer;
  index: number;
  active: boolean;
  label: string;
  onPress: (id: string | null) => void;
}) {
  const press = useCallback(() => onPress(active ? null : viewer.id), [active, onPress, viewer.id]);
  return (
    <Pressable
      onPress={press}
      accessibilityLabel={label}
      // The browser's own tooltip on web (spec 48.2e: the name and the page they are on).
      {...({ title: label } as object)}
      style={[
        styles.avatar,
        { backgroundColor: viewer.color, marginLeft: index === 0 ? 0 : -6 },
        active ? styles.avatarActive : null,
      ]}
      testID={`figcraft-presence-avatar-${viewer.id}`}
    >
      <Text style={styles.avatarText}>{viewer.initials || initialsOf(viewer.name)}</Text>
    </Pressable>
  );
}

function PersonRow({
  viewer,
  where,
  following,
  onPress,
}: {
  viewer: FigcraftFigmaViewer;
  where: string;
  following: boolean;
  onPress: (id: string | null) => void;
}) {
  const press = useCallback(
    () => onPress(following ? null : viewer.id),
    [following, onPress, viewer.id],
  );
  return (
    <Pressable
      onPress={press}
      style={styles.personRow}
      testID={`figcraft-presence-row-${viewer.id}`}
    >
      <View style={[styles.avatarSmall, { backgroundColor: viewer.color }]}>
        <Text style={styles.avatarSmallText}>{viewer.initials || initialsOf(viewer.name)}</Text>
      </View>
      <View style={styles.flex}>
        <Text style={styles.personName} numberOfLines={1}>
          {viewer.name}
        </Text>
        <Text style={styles.muted} numberOfLines={1}>
          {where}
        </Text>
      </View>
    </Pressable>
  );
}

export function FollowBanner({
  viewer,
  onStop,
}: {
  viewer: FigcraftFigmaViewer;
  onStop: () => void;
}) {
  const { t } = useTranslation();
  return (
    <View style={[styles.followBanner, { borderColor: viewer.color }]} testID="figcraft-following">
      <View style={[styles.dot, { backgroundColor: viewer.color }]} />
      <Text style={styles.followText}>
        {t("figcraft.presence.following", { name: viewer.name })}
      </Text>
      <Button size="sm" variant="outline" onPress={onStop} testID="figcraft-following-stop">
        {t("figcraft.presence.stop")}
      </Button>
    </View>
  );
}

// ── Comments tab ────────────────────────────────────────────────────────

export function CommentsTab({
  comments,
  error,
  showResolved,
  onShowResolved,
  activeThread,
  onOpenThread,
  onReply,
  onResolve,
  onCreate,
  newCommentWhere,
  onClose,
}: {
  comments: FigcraftFigmaComment[] | null;
  error: string | null;
  showResolved: boolean;
  onShowResolved: (resolved: boolean) => void;
  activeThread: string | null;
  onOpenThread: (thread: CommentThread) => void;
  onReply: (thread: CommentThread, message: string) => Promise<string | null>;
  onResolve: (thread: CommentThread) => Promise<string | null>;
  onCreate: (message: string) => Promise<string | null>;
  /** Where a new comment goes ("Card", "the middle of the view"). */
  newCommentWhere: () => Promise<string>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const threads = useMemo(() => commentThreads(comments ?? []), [comments]);
  const listed = threads.filter((thread) => thread.root.resolved === showResolved);
  const [composing, setComposing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const startNew = useCallback(() => {
    setDraft("");
    void newCommentWhere().then(setComposing);
  }, [newCommentWhere]);
  const cancelNew = useCallback(() => setComposing(null), []);
  const post = useCallback(() => {
    const message = draft.trim();
    if (!message) return;
    void onCreate(message).then((problem) => {
      setFailure(problem);
      if (!problem) setComposing(null);
      return problem;
    });
  }, [draft, onCreate]);
  const filter = useCallback(
    (value: string) => onShowResolved(value === "resolved"),
    [onShowResolved],
  );
  return (
    <View style={styles.comments} testID="figcraft-comments">
      <View style={styles.tabs}>
        <Pressable onPress={onClose} style={styles.tab} testID="figcraft-tab-properties">
          <Text style={styles.tabText}>{t("figcraft.editor.propertiesTab")}</Text>
        </Pressable>
        <View style={[styles.tab, styles.tabActive]}>
          <Text style={[styles.tabText, styles.tabTextActive]}>
            {t("figcraft.editor.commentsTab")}
          </Text>
        </View>
      </View>
      <View style={styles.commentsTools}>
        <SegmentedControl
          size="sm"
          value={showResolved ? "resolved" : "open"}
          onValueChange={filter}
          options={[
            { value: "open", label: t("figcraft.figma.open") },
            { value: "resolved", label: t("figcraft.figma.resolved") },
          ]}
        />
        <Button size="sm" variant="outline" onPress={startNew} testID="figcraft-comment-new">
          {t("figcraft.figma.newComment")}
        </Button>
      </View>
      {composing !== null ? (
        <View style={styles.composer} testID="figcraft-comment-composer">
          <Text style={styles.muted}>
            {t("figcraft.figma.newCommentWhere", { where: composing })}
          </Text>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder={t("figcraft.figma.newCommentPlaceholder")}
            style={styles.input}
            multiline
            testID="figcraft-comment-new-input"
          />
          <View style={styles.row}>
            <Button size="sm" variant="default" onPress={post} testID="figcraft-comment-post">
              {t("figcraft.figma.post")}
            </Button>
            <Button size="sm" variant="ghost" onPress={cancelNew}>
              {t("figcraft.figma.cancel")}
            </Button>
          </View>
        </View>
      ) : null}
      {failure || error ? (
        <Text style={styles.error}>
          {t("figcraft.figma.commentFailed", { reason: failure ?? error })}
        </Text>
      ) : null}
      <ScrollView contentContainerStyle={styles.commentList}>
        {listed.length === 0 ? (
          <Text style={styles.muted}>
            {showResolved ? t("figcraft.figma.noResolved") : t("figcraft.figma.noComments")}
          </Text>
        ) : null}
        {listed.map((thread) => (
          <ThreadRow
            key={thread.root.id}
            thread={thread}
            open={thread.root.id === activeThread}
            onOpen={onOpenThread}
            onReply={onReply}
            onResolve={onResolve}
          />
        ))}
      </ScrollView>
    </View>
  );
}

function ThreadRow({
  thread,
  open,
  onOpen,
  onReply,
  onResolve,
}: {
  thread: CommentThread;
  open: boolean;
  onOpen: (thread: CommentThread) => void;
  onReply: (thread: CommentThread, message: string) => Promise<string | null>;
  onResolve: (thread: CommentThread) => Promise<string | null>;
}) {
  const { t } = useTranslation();
  const [reply, setReply] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const root = thread.root;
  const press = useCallback(() => onOpen(thread), [onOpen, thread]);
  const send = useCallback(() => {
    const message = reply.trim();
    if (!message) return;
    void onReply(thread, message).then((problem) => {
      setFailure(problem);
      if (!problem) setReply("");
      return problem;
    });
  }, [onReply, reply, thread]);
  const resolve = useCallback(
    () =>
      void onResolve(thread).then((problem) => {
        setFailure(problem);
        return problem;
      }),
    [onResolve, thread],
  );
  return (
    <View
      style={[styles.thread, open ? styles.threadOpen : null]}
      testID={`figcraft-thread-${root.id}`}
    >
      <Pressable onPress={press} style={styles.threadHead}>
        <View style={[styles.avatarSmall, { backgroundColor: PIN_COLOR }]}>
          <Text style={styles.avatarSmallText}>{root.orderId ?? initialsOf(root.author)}</Text>
        </View>
        <View style={styles.flex}>
          <View style={styles.row}>
            <Text style={styles.commentAuthor} numberOfLines={1}>
              {root.author}
            </Text>
            <Text style={styles.muted}>{formatTimeAgo(new Date(root.createdAt_ms))}</Text>
          </View>
          <Text style={styles.commentText}>{root.message}</Text>
          <View style={styles.row}>
            {thread.replies.length > 0 ? (
              <Text style={styles.muted}>
                {t("figcraft.figma.replies", { count: thread.replies.length })}
              </Text>
            ) : null}
            {root.pageName ? (
              <Text style={styles.muted}>
                {t("figcraft.figma.pageLabel", { page: root.pageName })}
              </Text>
            ) : null}
          </View>
        </View>
      </Pressable>
      {open ? (
        <View style={styles.threadBody}>
          {thread.replies.map((item) => (
            <View key={item.id} style={styles.reply}>
              <View style={styles.row}>
                <Text style={styles.commentAuthor}>{item.author}</Text>
                <Text style={styles.muted}>{formatTimeAgo(new Date(item.createdAt_ms))}</Text>
              </View>
              <Text style={styles.commentText}>{item.message}</Text>
            </View>
          ))}
          <TextInput
            value={reply}
            onChangeText={setReply}
            placeholder={t("figcraft.figma.replyPlaceholder")}
            style={styles.input}
            testID={`figcraft-thread-reply-${root.id}`}
          />
          <View style={styles.row}>
            <Button
              size="sm"
              variant="default"
              onPress={send}
              testID={`figcraft-thread-send-${root.id}`}
            >
              {t("figcraft.figma.reply")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onPress={resolve}
              testID={`figcraft-thread-resolve-${root.id}`}
            >
              {root.resolved ? t("figcraft.figma.reopen") : t("figcraft.figma.resolve")}
            </Button>
          </View>
          {failure ? (
            <Text style={styles.error}>
              {t("figcraft.figma.commentFailed", { reason: failure })}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

// ── the whole thing for an open Figma file ──────────────────────────────

/** Seen time of each file's comments in this app run (the badge counts newer ones). */
const commentsSeen = new Map<string, number>();

export function useFigmaLive(input: {
  serverId: string;
  path: string;
  enabled: boolean;
  commentsOpen: boolean;
}) {
  const { t } = useTranslation();
  const presence = useFigmaPresence(input.serverId, input.path, input.enabled);
  const comments = useFigmaComments(input.serverId, input.path, input.enabled);
  const [editor, setEditor] = useState<EditorHandle | null>(null);
  const [following, setFollowing] = useState<string | null>(null);
  const [showResolved, setShowResolved] = useState(false);
  const [activeThread, setActiveThread] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ id: string; seq: number } | null>(null);
  const [seen, setSeen] = useState(() => commentsSeen.get(input.path) ?? 0);
  const viewers = useMemo(() => presence?.viewers ?? [], [presence]);
  const threads = useMemo(() => commentThreads(comments.comments ?? []), [comments.comments]);
  const followed = following ? (viewers.find((viewer) => viewer.id === following) ?? null) : null;

  useEffect(() => {
    if (!input.commentsOpen || !comments.comments) return;
    const latest = Math.max(
      Date.now(),
      ...comments.comments.map((comment) => comment.createdAt_ms),
    );
    commentsSeen.set(input.path, latest);
    setSeen(latest);
  }, [comments.comments, input.commentsOpen, input.path]);

  const stopFollowing = useCallback(() => setFollowing(null), []);
  const openThread = useCallback(
    (thread: CommentThread) => {
      setActiveThread((current) => (current === thread.root.id ? null : thread.root.id));
      setFollowing(null);
      const root = thread.root;
      const go = async () => {
        if (editor && root.pageName && editor.page && root.pageName !== editor.page)
          await editor.openPage(root.pageName);
        setFocusRequest((current) => ({ id: root.id, seq: (current?.seq ?? 0) + 1 }));
      };
      void go();
    },
    [editor],
  );
  const pinClicked = useCallback((id: string) => {
    setActiveThread(id);
  }, []);
  usePresenceBridge({
    editor,
    viewers,
    threads,
    showPins: input.commentsOpen,
    showResolved,
    activeThread,
    following,
    onStopFollowing: stopFollowing,
    onPinClicked: pinClicked,
    focusRequest,
  });

  const pageIdOf = useCallback(
    (name: string | null) => presence?.pages?.find((page) => page.name === name)?.id ?? null,
    [presence],
  );
  const placeRef = useRef<{ nodePath: [string, number][] | null; x: number; y: number } | null>(
    null,
  );
  const newCommentWhere = useCallback(async () => {
    placeRef.current = null;
    const answer = editor ? await bridgeCall(editor, {}) : null;
    const selection = answer?.selection;
    if (selection) {
      placeRef.current = {
        nodePath: selection.path,
        x: selection.origin[0],
        y: selection.origin[1],
      };
      return selection.path.at(-1)?.[0] ?? t("figcraft.figma.newCommentAtView");
    }
    const center = answer?.view?.center ?? [0, 0];
    placeRef.current = { nodePath: null, x: center[0], y: center[1] };
    return t("figcraft.figma.newCommentAtView");
  }, [editor, t]);
  const create = useCallback(
    (message: string) => {
      const place = placeRef.current ?? { nodePath: null, x: 0, y: 0 };
      return comments.add({
        message,
        pageId: pageIdOf(editor?.page ?? null),
        x: place.x,
        y: place.y,
        nodePath: place.nodePath,
        offsetX: 0,
        offsetY: 0,
      });
    },
    [comments, editor, pageIdOf],
  );
  const reply = useCallback(
    (thread: CommentThread, message: string) => comments.add({ message, parentId: thread.root.id }),
    [comments],
  );
  const resolve = useCallback(
    (thread: CommentThread) => comments.resolve(thread.root.id, !thread.root.resolved),
    [comments],
  );

  return {
    presence,
    viewers,
    editor,
    setEditor,
    following: followed,
    follow: setFollowing,
    stopFollowing,
    comments: comments.comments,
    commentsError: comments.error,
    unread: unreadCount(comments.comments ?? [], seen),
    openCount: threads.filter((thread) => !thread.root.resolved).length,
    showResolved,
    setShowResolved,
    activeThread,
    openThread,
    reply,
    resolve,
    create,
    newCommentWhere,
  };
}

export type FigmaLive = ReturnType<typeof useFigmaLive>;

const styles = StyleSheet.create((theme: Theme) => ({
  flex: { flex: 1, minWidth: 0 },
  row: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2], flexWrap: "wrap" },
  muted: { fontSize: 12, color: theme.colors.foregroundMuted },
  error: { fontSize: 12, color: theme.colors.destructive },
  avatars: { flexDirection: "row", alignItems: "center", position: "relative" },
  avatar: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: theme.colors.surface0,
  },
  avatarActive: { borderColor: theme.colors.accent },
  avatarText: { fontSize: 11, fontWeight: theme.fontWeight.semibold, color: "#ffffff" },
  moreAvatar: { backgroundColor: theme.colors.surface2 },
  moreText: { fontSize: 10, fontWeight: theme.fontWeight.semibold, color: theme.colors.foreground },
  chevron: {
    paddingHorizontal: theme.spacing[1],
    paddingVertical: 2,
    borderRadius: theme.borderRadius.md,
  },
  chevronText: { fontSize: 14, color: theme.colors.foregroundMuted },
  peopleList: {
    position: "absolute",
    top: 32,
    right: 0,
    width: 240,
    zIndex: 10,
    padding: theme.spacing[2],
    gap: theme.spacing[1],
    borderRadius: theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
  },
  listTitle: {
    fontSize: 12,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foregroundMuted,
    paddingBottom: theme.spacing[1],
  },
  personRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    padding: theme.spacing[1],
    borderRadius: theme.borderRadius.md,
  },
  personName: { fontSize: 13, color: theme.colors.foreground },
  avatarSmall: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarSmallText: { fontSize: 10, fontWeight: theme.fontWeight.semibold, color: "#ffffff" },
  followBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    marginHorizontal: theme.spacing[3],
    marginTop: theme.spacing[2],
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[1],
    borderWidth: 1,
    borderRadius: theme.borderRadius.lg,
    backgroundColor: theme.colors.surface1,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  followText: { flex: 1, fontSize: 13, color: theme.colors.foreground },
  comments: {
    width: 320,
    borderLeftWidth: 1,
    borderLeftColor: theme.colors.border,
    padding: theme.spacing[3],
    gap: theme.spacing[2],
  },
  tabs: {
    flexDirection: "row",
    gap: theme.spacing[3],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  tab: { paddingBottom: theme.spacing[2] },
  tabActive: { borderBottomWidth: 2, borderBottomColor: theme.colors.foreground },
  tabText: { fontSize: 13, color: theme.colors.foregroundMuted },
  tabTextActive: { color: theme.colors.foreground, fontWeight: theme.fontWeight.semibold },
  commentsTools: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing[2],
  },
  composer: { gap: theme.spacing[2] },
  input: {
    minHeight: 32,
    paddingHorizontal: theme.spacing[2],
    paddingVertical: theme.spacing[1],
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.borderRadius.md,
    color: theme.colors.foreground,
    fontSize: 13,
  },
  commentList: { gap: theme.spacing[2], paddingBottom: theme.spacing[6] },
  thread: { borderRadius: theme.borderRadius.md, padding: theme.spacing[2], gap: theme.spacing[2] },
  threadOpen: { backgroundColor: theme.colors.surface1 },
  threadHead: { flexDirection: "row", gap: theme.spacing[2], alignItems: "flex-start" },
  threadBody: { gap: theme.spacing[2], paddingLeft: 30 },
  reply: { gap: 2 },
  commentAuthor: {
    fontSize: 12,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  commentText: { fontSize: 13, color: theme.colors.foreground },
}));
