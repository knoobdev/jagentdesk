import Constants from "expo-constants";
import { Platform } from "react-native";
import type { HelloClientInfo } from "@jagentdesk/protocol/daemon-clients";
import {
  resolveNativeClientIdentity,
  type NativePlatformConstantsInput,
} from "./client-info-parsers";

/**
 * The name, platform, OS and device model this app shows in a host's Connected clients list
 * (ADR-0087, Paseo #11902). The hello keeps clientType "mobile".
 */
export function resolveAppClientInfo(): HelloClientInfo {
  return resolveNativeClientIdentity({
    os: Platform.OS,
    version: Platform.Version,
    constants: Platform.constants as NativePlatformConstantsInput | undefined,
    deviceName: Constants.deviceName,
  }).clientInfo;
}
