import { AppearanceStyleBoundary } from "@/components/appearance-style-boundary";
import { memo, useMemo, useRef, useState } from "react";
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
  createStreamingMarkdownStabilizer,
  PENDING_MARKDOWN_LINK,
  splitStreamingMarkdown,
} from "./streaming";
import { MarkdownStreamingContext } from "./streaming-context";
import { useMarkdownSource, type MarkdownImageContext } from "./images";

import { MermaidFence, splitMermaidFences } from "./fence/mermaid";

const ThemedMarkdown = withUnistyles(EnrichedMarkdownText);
const MD4C_FLAGS = { latexMath: false, hardSoftBreaks: true, admonitions: true };

const regularStyle = (theme: Theme) => createMarkdownStyles(theme);
const compactStyle = (theme: Theme) => createMarkdownStyles(theme, true);
const mutedStyle = (theme: Theme) => createMarkdownStyles(theme, false, true);
const compactMutedStyle = (theme: Theme) => createMarkdownStyles(theme, true, true);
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
  const nativeStreaming = !isWeb && !!props.streaming;
  // Only completed lines affect block closure. Do not run mdast on every reveal frame.
  const completeLines = nativeStreaming
    ? props.text.slice(0, props.text.lastIndexOf("\n") + 1)
    : "";
  const boundary = useMemo(
    () => splitStreamingMarkdown(completeLines, true).head.length,
    [completeLines],
  );
  const tailStabilizerRef = useRef<ReturnType<typeof createStreamingMarkdownStabilizer> | null>(
    null,
  );
  if (!nativeStreaming || boundary === 0) return <MarkdownPart {...props} />;
  const tail = (tailStabilizerRef.current ??= createStreamingMarkdownStabilizer()).stabilize(
    props.text.slice(boundary),
  );
  const hasTail = tail.trim().length > 0;
  return (
    <>
      <MarkdownPart
        {...props}
        text={props.text.slice(0, boundary)}
        streaming={false}
        continues={hasTail}
      />
      {hasTail ? <MarkdownPart {...props} text={tail} streaming preStabilized /> : null}
    </>
  );
});

const MarkdownPart = memo(function MarkdownPart({
  text,
  continues = false,
  compact = false,
  muted = false,
  selectable = true,
  streaming = false,
  preStabilized = false,
  onLinkPress,
  ...imageContext
}: MarkdownRendererProps & { continues?: boolean; preStabilized?: boolean }) {
  const environment = useAssistantFileLinkEnvironment();
  const actions = useAssistantFileLinkActions();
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
  );
  const [image, setImage] = useState<ImageLightboxSource | null>(null);
  const pressLink = useStableEvent(({ url, sourceType }: LinkPressEvent) => {
    if (streaming && url === PENDING_MARKDOWN_LINK) return;
    const source = linkSource(url, sourceType);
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
      {image ? <AttachmentLightbox source={image} onClose={closeImage} /> : null}
    </MarkdownStreamingContext.Provider>
  );
  return (
    <AppearanceStyleBoundary>
      <MarkdownRendererFrame imageSources={imageSources}>{content}</MarkdownRendererFrame>
    </AppearanceStyleBoundary>
  );
});
