import { create } from "zustand";
import {
  openHostRoute,
  router,
  type Href,
} from "../../../packages/app/src/plugins/builtin/host-api";
import type { DeviceTab } from "./model";

// The selected device and tab live in the route (`?device=<key>&tab=<tab>`), so a device page is
// linkable and the phone's back goes from a device to the list. The Add device sheet is UI state.

export const DEVICES_SEGMENT = "remote-devices";

export function devicesRoute(serverId: string): string {
  return `/h/${encodeURIComponent(serverId)}/${DEVICES_SEGMENT}`;
}

export function openDevice(key: string, tab?: DeviceTab): void {
  router.setParams({ device: key, tab: tab ?? undefined });
}

export function openDeviceTab(tab: DeviceTab): void {
  router.setParams({ tab });
}

export function closeDevice(): void {
  router.setParams({ device: undefined, tab: undefined });
}

export function navigateToDevice(serverId: string, key: string): void {
  openHostRoute(`${devicesRoute(serverId)}?device=${encodeURIComponent(key)}` as Href, "navigate");
}

interface AddDeviceState {
  serverId: string | null;
  open: (serverId: string) => void;
  close: () => void;
}

export const useAddDeviceSheet = create<AddDeviceState>()((set) => ({
  serverId: null,
  open: (serverId) => set({ serverId }),
  close: () => set({ serverId: null }),
}));

export function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
