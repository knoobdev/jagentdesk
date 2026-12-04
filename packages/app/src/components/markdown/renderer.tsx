import { AppearanceStyleBoundary } from "@/components/appearance-style-boundary";
import { memo, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { EnrichedMarkdownText, type LinkPressEvent } from "react-native-enriched-markdown";
import { withUnistyles } from "react-native-unistyles";
import {
  useAssistantFileLinkActions,
  useAssistantFileLinkEnvironment,
} from "@/assistant-file-links";
import { useStableEvent } from "@/hooks/use-stable-event";
import { AttachmentLightbox, type ImageLightboxSource } from "@/components/attachment-lightbox";
import type { Theme } from "@/styles/theme";
import { isWeb } from "@/constants/platform";
import { MarkdownRendererFrame } from "./frame";
import { WEB_RENDERERS } from "./renderers";
import { createMarkdownStyles } from "./styles";
import { PENDING_MARKDOWN_IMAGE } from "./source";
import {
  createStreamingMarkdownSplitter,
  createStreamingMarkdownStabilizer,
  PENDING_MARKDOWN_LINK,
} from "./streaming";
import { MarkdownStreamingContext } from "./streaming-context";
import { useMarkdownSource, type MarkdownImageContext } from "./images";

import { MermaidFence, splitMermaidFences } from "./fence/mermaid";

const ThemedMarkdown = withUnistyles(EnrichedMarkdownText);
type AssistantFileLinkActions = ReturnType<typeof useAssistantFileLinkActions>;
const MD4C_FLAGS = { latexMath: false, hardSoftBreaks: true, admonitions: true };

/**
 * `withUnistyles` calls its mapping on every render. A new `markdownStyle` object each reveal frame
 * makes the web engine normalise the styles, rebuild every block style twice and hand every node
 * new style props, so a mapping returns the same object until a theme section changes. Reading the
 * sections through the theme proxy keeps the wrapper subscribed to theme changes.
 */
function memoByTheme<T>(build: (theme: Theme) => T): (theme: Theme) => T {
  let sections: unknown[] | null = null;
  let value: T;
  return (theme) => {
    const next = Object.values(theme);
    if (
      sections === null ||
      next.length !== sections.length ||
      next.some((section, index) => section !== sections?.[index])
    ) {
      sections = next;
      value = build(theme);
    }
    return value;
  };
}

const regularStyle = memoByTheme((theme) => createMarkdownStyles(theme));
const compactStyle = memoByTheme((theme) => createMarkdownStyles(theme, true));
const mutedStyle = memoByTheme((theme) => createMarkdownStyles(theme, false, true));
const compactMutedStyle = memoByTheme((theme) => createMarkdownStyles(theme, true, true));
const WEB_CONTAINER = { userSelect: "text" as const };

export interface MarkdownRendererProps extends MarkdownImageContext {
  text: string;
  compact?: boolean;
  muted?: boolean;
  selectable?: boolean;
  streaming?: boolean;
  onLinkPress?: (url: string) => unknown;
}

/** All Markdown surfaces share the same engine and source adaptation. */
export const MarkdownRenderer = memo(function MarkdownRenderer(props: MarkdownRendererProps) {
  const [split] = useState(createStreamingMarkdownSplitter);
  const [stabilizeTail] = useState(() => createStreamingMarkdownStabilizer().stabilize);
  // Head and tail are one message: an image keeps its acquisition when its block moves into the head.
  const imageOccurrence = useId();
  const { head, tail } = props.streaming ? split(props.text) : { head: [], tail: "" };
  // Without a head, the whole message is the first part.
  const parts =
    head.length === 0
      ? [{ text: props.text, streaming: props.streaming }]
      : head.map((text) => ({ text, streaming: false }));
  const stableTail = head.length === 0 ? "" : stabilizeTail(tail);
  const hasTail = stableTail.trim().length > 0;
  // The first part stays mounted from the first streamed frame to the completed message, so
  // completion and every boundary move re-render it instead of replacing it. That needs the same
  // children shape in every render: the parts, then the tail slot. Sealed head parts keep their
  // text, so they do not render again. A part is keyed by where it starts in the message, which
  // never changes while it streams. A part followed by another keeps its trailing block margin,
  // so the parts are spaced like one text.
  let partStart = 0;
  return (
    <>
      {parts.map((part, index) => {
        const start = partStart;
        partStart += part.text.length;
        return (
          <MarkdownPart
            key={start}
            {...props}
            text={part.text}
            streaming={part.streaming}
            continues={hasTail || index < parts.length - 1}
            imageOccurrence={imageOccurrence}
          />
        );
      })}
      {hasTail ? (
        <MarkdownPart
          key="tail"
          {...props}
          text={stableTail}
          streaming
          preStabilized
          imageOccurrence={imageOccurrence}
        />
      ) : null}
    </>
  );
});

interface MarkdownPartProps extends MarkdownRendererProps {
  /** Keeps the trailing block margin: another part of the same message follows. */
  continues?: boolean;
  preStabilized?: boolean;
  /** Identity of the message's image acquisitions, shared by its parts. */
  imageOccurrence: string;
}

const MarkdownPart = memo(function MarkdownPart({
  text,
  continues = false,
  compact = false,
  muted = false,
  selectable = true,
  streaming = false,
  preStabilized = false,
  onLinkPress,
  imageOccurrence,
  ...imageContext
}: MarkdownPartProps) {
  const environment = useAssistantFileLinkEnvironment();
  const actionsRef = useRef<AssistantFileLinkActions | null>(null);
  const environmentMatchesHost =
    !imageContext.serverId || imageContext.serverId === environment.serverId;
  const client =
    imageContext.client ??
    (environmentMatchesHost && environment.client?.readFile
      ? { readFile: environment.client.readFile.bind(environment.client) }
      : undefined);
  const stabilizerRef = useRef<ReturnType<typeof createStreamingMarkdownStabilizer> | null>(null);
  const stabilizedText = useMemo(() => {
    if (!streaming || preStabilized) return text;
    return (stabilizerRef.current ??= createStreamingMarkdownStabilizer()).stabilize(text);
  }, [streaming, preStabilized, text]);
  const { markdown, imageSources, linkRecognition, linkSource } = useMarkdownSource(
    stabilizedText,
    {
      workspaceRoot: environmentMatchesHost ? environment.workspaceRoot : undefined,
      serverId: environment.serverId,
      ...imageContext,
      client,
    },
    imageOccurrence,
  );
  const [image, setImage] = useState<ImageLightboxSource | null>(null);
  const pressLink = useStableEvent(({ url, sourceType }: LinkPressEvent) => {
    if (streaming && url === PENDING_MARKDOWN_LINK) return;
    const source = linkSource(url, sourceType);
    const actions = actionsRef.current;
    if (!actions) return;
    if (onLinkPress && !actions.canResolveFile(source)) onLinkPress(url);
    else actions.open(source, "main");
  });
  const pressImage = useStableEvent(({ url }: { url: string }) => {
    if (url !== PENDING_MARKDOWN_IMAGE) setImage({ type: "uri", uri: url });
  });
  const closeImage = useStableEvent(() => setImage(null));
  const segments = useMemo(
    () =>
      isWeb ? [{ kind: "markdown", id: "0", source: markdown }] : splitMermaidFences(markdown),
    [markdown],
  );
  let styleMapping = compact ? compactStyle : regularStyle;
  if (muted) styleMapping = compact ? compactMutedStyle : mutedStyle;
  const content = (
    <MarkdownStreamingContext.Provider value={streaming}>
      {segments.map((segment) =>
        segment.kind === "mermaid" ? (
          <MermaidFence key={`${segment.kind}:${segment.id}`} code={segment.source} />
        ) : (
          <ThemedMarkdown
            key={`${segment.kind}:${segment.id}`}
            markdown={segment.source}
            containerStyle={isWeb ? WEB_CONTAINER : undefined}
            uniProps={styleMapping}
            flavor="github"
            selectable={selectable}
            allowTrailingMargin={continues && segment === segments[segments.length - 1]}
            md4cFlags={MD4C_FLAGS}
            linkRecognition={linkRecognition}
            enableTaskListItemToggle={false}
            enableLinkPreview={false}
            enableBlockContextMenu={false}
            // JS reveal owns pacing; native fade animation is a separate experiment.
            streamingAnimation={false}
            onLinkPress={pressLink}
            onImagePress={pressImage}
            renderers={isWeb ? WEB_RENDERERS : undefined}
          />
        ),
      )}
      <FileLinkActionsBridge actionsRef={actionsRef} />
      {image ? <AttachmentLightbox source={image} onClose={closeImage} /> : null}
    </MarkdownStreamingContext.Provider>
  );
  return (
    <AppearanceStyleBoundary>
      <MarkdownRendererFrame imageSources={imageSources}>{content}</MarkdownRendererFrame>
    </AppearanceStyleBoundary>
  );
});

/**
 * Link presses need the file-link actions, whose hook runs a query observer. A streaming part
 * renders every reveal frame; this child renders only when the actions' own inputs change.
 */
const FileLinkActionsBridge = memo(function FileLinkActionsBridge({
  actionsRef,
}: {
  actionsRef: RefObject<AssistantFileLinkActions | null>;
}) {
  const actions = useAssistantFileLinkActions();
  useLayoutEffect(() => {
    actionsRef.current = actions;
  }, [actions, actionsRef]);
  return null;
});
