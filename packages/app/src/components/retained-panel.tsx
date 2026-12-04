import { createContext, memo, type ReactNode, useContext, useEffect, useState } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

const RetainedPanelActiveContext = createContext(true);

export function useRetainedPanelActive(): boolean {
  return useContext(RetainedPanelActiveContext);
}

// Spec 47.1: what a panel left more than five minutes ago may give back (a sandboxed frame is a
// renderer process of its own). Same window as a left plugin screen (route-boundary.tsx).
export const LEFT_PANEL_RELEASE_MS = 5 * 60_000;

/** True once the surrounding retained panel has been inactive for `afterMs`; false while active. */
export function useRetainedPanelReleased(afterMs: number = LEFT_PANEL_RELEASE_MS): boolean {
  const active = useRetainedPanelActive();
  const [released, setReleased] = useState(false);
  useEffect(() => {
    if (active) {
      setReleased(false);
      return;
    }
    const timer = setTimeout(() => setReleased(true), afterMs);
    return () => clearTimeout(timer);
  }, [active, afterMs]);
  return released && !active;
}

interface RetainedPanelProps {
  active: boolean;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

interface RetainedPanelActivityProps {
  active: boolean;
  children: ReactNode;
}

export function RetainedPanelActivity({ active, children }: RetainedPanelActivityProps) {
  const parentActive = useRetainedPanelActive();
  return (
    <RetainedPanelActiveContext value={parentActive && active}>
      {children}
    </RetainedPanelActiveContext>
  );
}

/**
 * Keeps expensive panel state mounted without letting an inactive panel render
 * on screen. The stable, non-collapsible native root is intentional: retained
 * panels must not detach or reparent their native descendants when visibility
 * changes.
 */
export const RetainedPanel = memo(function RetainedPanel({
  active,
  children,
  style,
  testID,
}: RetainedPanelProps) {
  const visibleStyle = StyleSheet.compose<ViewStyle, ViewStyle, ViewStyle>(styles.root, style);
  const panelStyle = active
    ? visibleStyle
    : StyleSheet.compose<ViewStyle, ViewStyle, ViewStyle>(visibleStyle, styles.hidden);

  return (
    <RetainedPanelActivity active={active}>
      <View
        collapsable={false}
        pointerEvents={active ? "auto" : "none"}
        style={panelStyle}
        testID={testID}
      >
        {children}
      </View>
    </RetainedPanelActivity>
  );
});

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  hidden: {
    display: "none",
  },
});
