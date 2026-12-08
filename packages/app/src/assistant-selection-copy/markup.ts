export const MARKDOWN_COPY_TAG_ATTRIBUTE = "data-jagentdesk-markdown-tag";
export const MARKDOWN_COPY_IGNORE_ATTRIBUTE = "data-jagentdesk-markdown-ignore";
export const MARKDOWN_COPY_LIST_MARKER_ATTRIBUTE = "data-jagentdesk-markdown-list-marker";
export const MARKDOWN_COPY_UNWRAP_ATTRIBUTE = "data-jagentdesk-markdown-unwrap";
/** A link JAgentDesk recognized in the reply text, as opposed to one the Markdown wrote. */
export const MARKDOWN_COPY_RECOGNIZED_LINK_ATTRIBUTE = "data-jagentdesk-markdown-recognized-link";
export const MARKDOWN_COPY_LIST_START_ATTRIBUTE = "data-jagentdesk-markdown-list-start";
export const MARKDOWN_COPY_LANGUAGE_ATTRIBUTE = "data-jagentdesk-markdown-language";
export const MARKDOWN_COPY_FENCE_SOURCE_ATTRIBUTE = "data-jagentdesk-markdown-fence-source";
export const MARKDOWN_COPY_ALIGN_ATTRIBUTE = "data-jagentdesk-markdown-align";
export const MARKDOWN_COPY_SRC_ATTRIBUTE = "data-jagentdesk-markdown-src";
export const MARKDOWN_COPY_ALT_ATTRIBUTE = "data-jagentdesk-markdown-alt";
/** Set by the Markdown library's web admonition renderer on the box and on its generated title. */
export const MARKDOWN_ADMONITION_TYPE_ATTRIBUTE = "data-enrm-admonition-type";
export const MARKDOWN_ADMONITION_TITLE_ATTRIBUTE = "data-enrm-admonition-title";
/** Set by the Markdown library's web KaTeX renderer on rendered math elements. */
export const MARKDOWN_MATH_SOURCE_ATTRIBUTE = "data-math-source";
export const MARKDOWN_MATH_DISPLAY_ATTRIBUTE = "data-display";
export const KATEX_MATHML_SELECTOR = ".katex-mathml, annotation, annotation-xml";

/**
 * Trailing line breaks, with any indentation that followed the last one.
 *
 * Both ways of copying code strip these, for the same reason: pasting a trailing
 * newline into a terminal runs the last line. A fence body always ends in one, and
 * ends in several when the author left blank lines before the closing fence; a
 * selection picks one up whenever it overshoots the end of a rendered line.
 */
export const TRAILING_CODE_LINE_BREAKS = /(\r?\n[ \t]*)+$/;

export const markdownCopyDataSet = {
  code: { jagentdeskMarkdownTag: "code" },
  pre: { jagentdeskMarkdownTag: "pre" },
  ignore: { jagentdeskMarkdownIgnore: "true" },
} as const;

export function markdownCopyCodeBlockDataSet(language: string | null | undefined) {
  const fenceLanguage = language?.trim().split(/\s+/)[0];
  return {
    ...markdownCopyDataSet.pre,
    ...(fenceLanguage ? { jagentdeskMarkdownLanguage: fenceLanguage } : {}),
  } as const;
}

export const MARKDOWN_COPY_IMAGE_SOURCES_ATTRIBUTE = "data-jagentdesk-markdown-image-sources";
export function markdownCopyImageSourcesDataSet(sources: Record<string, string>) {
  return { jagentdeskMarkdownImageSources: JSON.stringify(sources) };
}
