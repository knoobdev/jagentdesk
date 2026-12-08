import type { HelloClientInfo } from "@jagentdesk/protocol/daemon-clients";
import { getIsElectron } from "@/constants/platform";
import { getDesktopHost } from "@/desktop/host";
import {
  resolveDesktopClientIdentity,
  resolveWebClientIdentity,
  type DesktopIdentityInput,
  type WebNavigatorUserAgentData,
} from "./client-info-parsers";

interface WebRuntimeEnv {
  desktop?: DesktopIdentityInput | null;
  userAgent?: string;
  userAgentData?: WebNavigatorUserAgentData;
}

function readNavigatorUserAgentData(): WebNavigatorUserAgentData | undefined {
  if (typeof navigator === "undefined") return undefined;
  const candidate = (navigator as Navigator & { userAgentData?: WebNavigatorUserAgentData })
    .userAgentData;
  return candidate && typeof candidate === "object" ? candidate : undefined;
}

function resolveDesktopInput(env?: WebRuntimeEnv): DesktopIdentityInput | null {
  if (env && "desktop" in env) {
    return env.desktop ?? null;
  }
  return getIsElectron() ? getDesktopHost() : null;
}

function resolveUserAgentInput(env?: WebRuntimeEnv): string | undefined {
  if (env && "userAgent" in env) {
    return env.userAgent;
  }
  return typeof navigator !== "undefined" ? navigator.userAgent : undefined;
}

/**
 * The name, platform and OS this app shows in a host's Connected clients list (ADR-0087, Paseo
 * #11902). The hello keeps clientType "mobile": the daemon gates behaviour on it, and Paseo's
 * "browser" type is not part of this port, so only the parsed clientInfo is used.
 */
export function resolveAppClientInfo(env?: WebRuntimeEnv): HelloClientInfo {
  const desktop = resolveDesktopInput(env);
  if (desktop) {
    return resolveDesktopClientIdentity(desktop).clientInfo;
  }
  return resolveWebClientIdentity({
    userAgent: resolveUserAgentInput(env),
    userAgentData: env && "userAgentData" in env ? env.userAgentData : readNavigatorUserAgentData(),
  }).clientInfo;
}
