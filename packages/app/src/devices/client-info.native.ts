import Constants from "expo-constants";
import { Platform } from "react-native";
import type { HelloClientInfo, HelloClientPlatform } from "@jagentdesk/protocol/daemon-clients";

function mapNativePlatform(os: string): HelloClientPlatform {
  if (os === "ios") return "ios";
  if (os === "android") return "android";
  return "unknown";
}

/**
 * The name and platform this app shows in a host's Connected clients list (ADR-0087). The hello
 * keeps clientType "mobile": the daemon gates behaviour on it, and Paseo's "browser" type is not
 * part of this port.
 */
export function resolveAppClientInfo(): HelloClientInfo {
  const deviceName = Constants.deviceName?.trim();
  return {
    platform: mapNativePlatform(Platform.OS),
    ...(deviceName ? { name: deviceName.slice(0, 128) } : {}),
  };
}
