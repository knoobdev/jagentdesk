import { useTranslation } from "react-i18next";
import type { BuiltinAppleAccountSetupProps } from "./host";
import { useBuiltinPluginEnabled } from "./hooks";
import { builtinClientRegistry } from "./loaded";
import { BuiltinPluginTurnOnCard } from "./route-boundary";

/**
 * The Apple ID sign-in another feature offers (Sideload, ADR-0085), for Devices' touch setup.
 * While that feature is off on the host, sign-in shows "Signing the control app needs the
 * Sideload plugin." with "Turn on Sideload"; Apple's verification prompt shows nothing.
 */
export function BuiltinAppleAccountSetup(props: BuiltinAppleAccountSetupProps) {
  const setup = builtinClientRegistry.appleAccountSetup();
  const enabled = useBuiltinPluginEnabled(props.serverId, setup?.id ?? "sideload");
  if (setup && enabled) {
    const Setup = setup.component;
    return <Setup {...props} />;
  }
  if (props.mode === "verification") return null;
  return <AppleAccountSetupUnavailable serverId={props.serverId} />;
}

/** Whether Apple ID signing is available on the host: the feature offering it is on. */
export function useAppleAccountSetupAvailable(serverId: string): boolean {
  return useBuiltinPluginEnabled(
    serverId,
    builtinClientRegistry.appleAccountSetup()?.id ?? "sideload",
  );
}

/** "Signing the control app needs the Sideload plugin." with "Turn on Sideload" (ADR-0085). */
export function AppleAccountSetupUnavailable({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  return (
    <BuiltinPluginTurnOnCard
      serverId={serverId}
      id={builtinClientRegistry.appleAccountSetup()?.id ?? "sideload"}
      title={t("builtinPlugins.sideloadRequired")}
      turnOnLabel={t("builtinPlugins.turnOnSideload")}
      testID="apple-account-setup-plugin-off"
    />
  );
}
