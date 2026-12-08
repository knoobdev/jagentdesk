import { MARKDOWN_COPY_RECOGNIZED_LINK_ATTRIBUTE } from "@/assistant-selection-copy/markup";
import { Text } from "react-native";
import { forwardRef, useContext, useMemo, type ComponentProps } from "react";
import {
  registerKaTeXStyleLoader,
  type CodeBlockRendererProps,
  type LinkRendererProps,
  type MarkdownRenderers,
} from "react-native-enriched-markdown";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { buildInternalLinkRoute } from "@jagentdesk/protocol/internal-link";
import { classifyLink } from "@jagentdesk/protocol/link-classification";
import { parseFileProtocolUrl } from "@/assistant-file-links/parse";
import { useFileLink } from "@/assistant-file-links";
import { getIsElectron } from "@/constants/platform";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { HighlightedCodeBlock } from "@/components/highlighted-code-block";
import type { Theme } from "@/styles/theme";
import { MermaidFence } from "./fence/mermaid";
import { isRecognizedLink, markdownLinkSource } from "./source";
import { PENDING_MARKDOWN_LINK } from "./streaming";
import { MarkdownStreamingContext } from "./streaming-context";
import { WebBlockquote } from "./quote-block.web";

const ThemedCodeBlock = withUnistyles(HighlightedCodeBlock);
const codeStyle = (theme: Theme) => ({
  inheritedStyles: {
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.mono,
    fontSize: theme.fontSize.code,
  },
  textStyle: { backgroundColor: theme.colors.surface2, padding: 12, borderRadius: 8 },
});
function WebCodeBlock({ code, language }: CodeBlockRendererProps) {
  if (language?.toLowerCase() === "mermaid") return <MermaidFence code={code} />;
  return <ThemedCodeBlock code={code} language={language} uniProps={codeStyle} />;
}

function PendingWebLink({
  anchorProps,
  children,
}: Pick<LinkRendererProps, "anchorProps" | "children">) {
  const style = useMemo(
    () => ({ ...anchorProps.style, overflowWrap: "anywhere" as const }),
    [anchorProps.style],
  );
  return <span style={style}>{children}</span>;
}

function WebLink(props: LinkRendererProps) {
  const streaming = useContext(MarkdownStreamingContext);
  if (streaming && props.link.url === PENDING_MARKDOWN_LINK) {
    return <PendingWebLink anchorProps={props.anchorProps}>{props.children}</PendingWebLink>;
  }
  return <InteractiveWebLink {...props} />;
}

function resolveWebAnchorHref(rawHref: string | undefined): string | undefined {
  if (!rawHref) return undefined;
  if (parseFileProtocolUrl(rawHref) || /^[A-Za-z]:[\\/]/.test(rawHref)) {
    return rawHref;
  }
  const classified = classifyLink(rawHref);
  if (classified.kind === "block") {
    // Blocked schemes and unroutable jagentdesk:// links become inert spans.
    // Non-URL strings (reason === "invalid") stay intact for relative/workspace file paths.
    return classified.reason === "invalid" ? rawHref : undefined;
  }
  if (classified.kind === "internal") {
    // On plain browser Web, rewrite navigable jagentdesk:// links to their in-app route so
    // middle-click opens a new JAgentDesk Web tab instead of launching Desktop. On Electron,
    // keep jagentdesk:// so setWindowOpenHandler routes it through the desktop opener.
    return getIsElectron() ? rawHref : buildInternalLinkRoute(classified.target);
  }
  return rawHref;
}

function InteractiveWebLink({ link, anchorProps, children }: LinkRendererProps) {
  const { tooltipPath, onHoverIn } = useFileLink(markdownLinkSource(link.url, link.sourceType));
  const resolvedHref = resolveWebAnchorHref(anchorProps.href);
  const anchorStyle = useMemo(
    () => ({ ...anchorProps.style, overflowWrap: "anywhere" as const }),
    [anchorProps.style],
  );
  // Selection copy pastes a link JAgentDesk recognized as the text the reply showed.
  const recognized = isRecognizedLink(link);
  const copyAnchorProps = useMemo(
    () =>
      recognized
        ? { ...anchorProps, [MARKDOWN_COPY_RECOGNIZED_LINK_ATTRIBUTE]: "true" }
        : anchorProps,
    [anchorProps, recognized],
  );
  if (resolvedHref === undefined) {
    return <span style={anchorStyle}>{children}</span>;
  }
  const anchor = (
    <a {...copyAnchorProps} href={resolvedHref} style={anchorStyle}>
      {children}
    </a>
  );
  return (
    <Tooltip delayDuration={400}>
      <TooltipTrigger asChild onHoverIn={onHoverIn}>
        <InlineLinkTrigger>{anchor}</InlineLinkTrigger>
      </TooltipTrigger>
      {tooltipPath ? (
        <TooltipContent side="top" align="start" maxWidth={520}>
          <Text selectable={false} style={styles.tooltipPath}>
            {tooltipPath}
          </Text>
        </TooltipContent>
      ) : null}
    </Tooltip>
  );
}
// TooltipTrigger also supplies native Pressable handlers; forward only DOM events.
// A View renders a div, which is invalid inside the library's prose paragraphs.
const InlineLinkTrigger = forwardRef<HTMLSpanElement, ComponentProps<"span">>(
  function InlineLinkTrigger({ children, onMouseEnter, onMouseLeave, onFocus, onBlur }, ref) {
    return (
      <span
        ref={ref}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        onFocus={onFocus}
        onBlur={onBlur}
      >
        {children}
      </span>
    );
  },
);
const styles = StyleSheet.create((theme) => ({
  tooltipPath: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.normal,
  },
}));

registerKaTeXStyleLoader(async () => {
  const mod = await import("./katex-styles.web");
  mod.ensureKaTeXStyles();
});

export const WEB_RENDERERS: MarkdownRenderers = {
  codeBlock: WebCodeBlock,
  link: WebLink,
  blockquote: WebBlockquote,
};
