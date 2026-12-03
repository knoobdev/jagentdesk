import { useEffect } from "react";
import { BackHandler } from "react-native";

/**
 * The phone's system back leaves a device page for its list (spec 45.2, A45.11). The device is a
 * route param that `router.setParams` replaces, so without this the back would leave Devices.
 */
export function useBackToDeviceList(enabled: boolean, goBack: () => void): void {
  useEffect(() => {
    if (!enabled) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      goBack();
      return true;
    });
    return () => subscription.remove();
  }, [enabled, goBack]);
}
