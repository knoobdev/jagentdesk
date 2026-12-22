import type { PluginTheme } from "@jagentdesk/plugin";
import { openExternalUrl } from "@jagentdesk/plugin/client";
import React, { useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { parseInline, parseMarkdown, type Block, type Inline } from "../shared/diagram/markdown";
import { useOptionalMonoFont } from "./runtime";
import { Text } from "./typography";

export function MarkdownText({
  text,
  theme,
  compact = false,
  color,
  monoFont,
}: {
  text: string;
  theme: PluginTheme;
  compact?: boolean;
  color?: string;
  monoFont?: string;
}) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  const codeFont = useOptionalMonoFont(monoFont);
  return (
    <View style={{ gap: compact ? 6 : 8 }}>
      {blocks.map((block, index) => (
        <BlockView key={index} block={block} theme={theme} color={color} monoFont={codeFont} />
      ))}
    </View>
  );
}

/** One line of inline Markdown (links, emphasis, code), nested inside a caller's styled Text. */
export function InlineMarkdown({
  text,
  theme,
  monoFont,
}: {
  text: string;
  theme: PluginTheme;
  monoFont?: string;
}) {
  const content = useMemo(() => parseInline(text), [text]);
  const codeFont = useOptionalMonoFont(monoFont);
  return <Spans content={content} theme={theme} monoFont={codeFont} />;
}

function BlockView({
  block,
  theme,
  color,
  monoFont,
}: {
  block: Block;
  theme: PluginTheme;
  color?: string;
  monoFont: string;
}) {
  const body = {
    color: color ?? theme.colors.foreground,
    fontSize: 13.5,
    lineHeight: 20,
  };

  if (block.kind === "rule") {
    return (
      <View
        style={{
          height: StyleSheet.hairlineWidth,
          backgroundColor: theme.colors.border,
          marginVertical: 4,
        }}
      />
    );
  }

  if (block.kind === "code") {
    return (
      <View
        style={{
          borderRadius: 8,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface2,
          padding: 10,
        }}
      >
        <Text
          selectable
          style={{
            color: theme.colors.foreground,
            fontFamily: monoFont,
            fontSize: 12,
            lineHeight: 18,
          }}
        >
          {block.text}
        </Text>
      </View>
    );
  }

  if (block.kind === "heading") {
    return (
      <Text
        selectable
        style={{
          ...body,
          fontSize: Math.max(14, 20 - block.level),
          fontWeight: "700",
        }}
      >
        <Spans content={block.content} theme={theme} monoFont={monoFont} />
      </Text>
    );
  }

  if (block.kind === "quote") {
    return (
      <View
        style={{ paddingLeft: 12 }}
      >
        <Text selectable style={{ ...body, color: theme.colors.foregroundMuted }}>
          <Spans content={block.content} theme={theme} monoFont={monoFont} />
        </Text>
      </View>
    );
  }

  if (block.kind === "bullet" || block.kind === "ordered") {
    return (
      <View style={{ gap: 4 }}>
        {block.items.map((item, index) => (
          <View key={index} style={{ flexDirection: "row", gap: 8 }}>
            <Text style={{ ...body, color: theme.colors.foregroundMuted }}>
              {block.kind === "bullet" ? "•" : `${block.start + index}.`}
            </Text>
            <Text selectable style={{ ...body, flex: 1 }}>
              <Spans content={item} theme={theme} monoFont={monoFont} />
            </Text>
          </View>
        ))}
      </View>
    );
  }

  return (
    <Text selectable style={body}>
      <Spans content={block.content} theme={theme} monoFont={monoFont} />
    </Text>
  );
}

function Spans({ content, theme, monoFont }: { content: Inline[]; theme: PluginTheme; monoFont: string }) {
  return (
    <>
      {content.map((span, index) => {
        if (span.kind === "bold") {
          return (
            <Text key={index} style={{ fontWeight: "700" }}>
              {span.text}
            </Text>
          );
        }
        if (span.kind === "italic") {
          return (
            <Text key={index} style={{ fontStyle: "italic" }}>
              {span.text}
            </Text>
          );
        }
        if (span.kind === "code") {
          return (
            <Text
              key={index}
              style={{
                fontFamily: monoFont,
                fontSize: 12,
                color: theme.colors.accent,
                backgroundColor: theme.colors.surface2,
              }}
            >
              {span.text}
            </Text>
          );
        }
        if (span.kind === "link") {
          return (
            <Text
              key={index}
              accessibilityRole="link"
              onPress={() => void openExternalUrl(span.url)}
              style={{ color: theme.colors.accent, textDecorationLine: "underline" }}
            >
              {span.text}
            </Text>
          );
        }
        return <Text key={index}>{span.text}</Text>;
      })}
    </>
  );
}
