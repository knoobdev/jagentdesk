import { TextInput as PaseoTextInput } from "@jagentdesk/plugin/client/react-native";
import React, { createContext, forwardRef, useContext } from "react";
import {
  StyleSheet,
  Text as RNText,
  type StyleProp,
  type TextProps,
  type TextStyle,
} from "react-native";
import {
  DEFAULT_TYPOGRAPHY,
  scaleFontSize,
  scaleLineHeight,
  type HostTypography,
} from "../shared/logic/font";

export const TypographyContext = createContext<HostTypography>(DEFAULT_TYPOGRAPHY);
export const TypographyProvider = TypographyContext.Provider;

const InMonoContext = createContext(false);

export function useTypographyContext(): HostTypography {
  return useContext(TypographyContext);
}

function flattenTextStyle<T extends TextStyle>(style: StyleProp<T>): TextStyle | undefined {
  if (typeof StyleSheet?.flatten === "function") {
    return StyleSheet.flatten(style);
  }
  if (!style) return undefined;
  if (Array.isArray(style)) {
    const merged: TextStyle = {};
    let hasAny = false;
    for (const item of style) {
      const part = flattenTextStyle(item as StyleProp<T>);
      if (part) {
        Object.assign(merged, part);
        hasAny = true;
      }
    }
    return hasAny ? merged : undefined;
  }
  return typeof style === "object" ? (style as TextStyle) : undefined;
}

function resolveTextStyle<T extends TextStyle>(
  style: StyleProp<T>,
  typography: HostTypography,
  inMono: boolean,
): { style: StyleProp<T>; isMono: boolean } {
  const flat = flattenTextStyle(style);
  const hasExplicitFontFamily =
    typeof flat?.fontFamily === "string" && flat.fontFamily.length > 0;
  const isMono = hasExplicitFontFamily && flat.fontFamily === typography.monoFont;

  const needsUiFont = !inMono && !hasExplicitFontFamily && typography.uiFont !== null;
  const hasFontSize =
    typeof flat?.fontSize === "number" && Number.isFinite(flat.fontSize) && flat.fontSize > 0;
  const scale = isMono || (inMono && !hasExplicitFontFamily)
    ? typography.codeScale
    : typography.bodyScale;
  const needsScale = hasFontSize && scale !== 1;

  if (!needsUiFont && !needsScale) {
    return { style, isMono };
  }

  const override: TextStyle = {};
  if (needsUiFont && typography.uiFont !== null) {
    override.fontFamily = typography.uiFont;
  }
  if (needsScale && flat && typeof flat.fontSize === "number") {
    const fontSize = scaleFontSize(flat.fontSize, scale);
    override.fontSize = fontSize;
    if (typeof flat.lineHeight === "number" && Number.isFinite(flat.lineHeight) && flat.lineHeight > 0) {
      override.lineHeight = scaleLineHeight(flat.lineHeight, scale, fontSize);
    }
  }

  return { style: [style, override] as StyleProp<T>, isMono };
}

export const Text = forwardRef<RNText, TextProps>(function ScaledText(
  { style, children, ...rest },
  ref,
) {
  const typography = useTypographyContext();
  const inMono = useContext(InMonoContext);
  const resolved = resolveTextStyle(style, typography, inMono);
  const content = resolved.isMono ? (
    <InMonoContext.Provider value={true}>{children}</InMonoContext.Provider>
  ) : (
    children
  );
  return (
    <RNText ref={ref} {...rest} style={resolved.style}>
      {content}
    </RNText>
  );
});

type PaseoTextInputProps = React.ComponentProps<typeof PaseoTextInput>;

export function TextInput({ style, ...rest }: PaseoTextInputProps) {
  const typography = useTypographyContext();
  const resolved = resolveTextStyle(style, typography, false);
  return <PaseoTextInput {...rest} style={resolved.style} />;
}
