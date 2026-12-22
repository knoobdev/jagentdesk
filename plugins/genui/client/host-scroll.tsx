import * as hostUi from "@jagentdesk/plugin/client/ui";
import { ScrollView as NativeScrollView } from "react-native";

/**
 * Paseo 0.19+ exports a ScrollView that keeps horizontal swipes from opening the mobile side panels.
 * Older hosts do not, so fall back to the React Native one and keep the plugin's minimum Paseo version.
 */
function hostScrollView(): typeof NativeScrollView | undefined {
  try {
    return (hostUi as unknown as { ScrollView?: typeof NativeScrollView }).ScrollView;
  } catch {
    return undefined;
  }
}

export const ScrollView: typeof NativeScrollView = hostScrollView() ?? NativeScrollView;
