import { useEffect, useMemo } from "react";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import {
  useHostRuntimeClient,
  useHostRuntimeIsConnected,
} from "../../../packages/app/src/plugins/builtin/host-api";
import { remoteDevicesApiFor, errorMessage, type RemoteDevicesApi } from "./api";
import { mergeActivity, type DeviceFilter } from "./model";
import type {
  RemoteDeviceActivity,
  RemoteDevicePairingOffer,
  RemoteDeviceTransfer,
  RemoteDeviceView,
} from "./types";

// Per-host state of the Devices section: the device list, pairing offers, transfers and recent
// activity, kept current by the `remote_devices.*` pushes; plus the section's view state shared by
// the left column and the page.

export interface HostDevicesState {
  loaded: boolean;
  error: string | null;
  devices: Record<string, RemoteDeviceView>;
  offers: Record<string, RemoteDevicePairingOffer>;
  transfers: Record<string, RemoteDeviceTransfer>;
  activity: RemoteDeviceActivity[];
  query: string;
  filter: DeviceFilter;
  layout: "list" | "grid";
}

const EMPTY: HostDevicesState = {
  loaded: false,
  error: null,
  devices: {},
  offers: {},
  transfers: {},
  activity: [],
  query: "",
  filter: "all",
  layout: "list",
};

interface Store {
  hosts: Record<string, HostDevicesState>;
  patch: (serverId: string, patch: (state: HostDevicesState) => Partial<HostDevicesState>) => void;
}

export const useRemoteDevicesStore = create<Store>()((set) => ({
  hosts: {},
  patch: (serverId, patch) =>
    set((state) => {
      const current = state.hosts[serverId] ?? EMPTY;
      return { hosts: { ...state.hosts, [serverId]: { ...current, ...patch(current) } } };
    }),
}));

function patchHost(
  serverId: string,
  patch: (state: HostDevicesState) => Partial<HostDevicesState>,
): void {
  useRemoteDevicesStore.getState().patch(serverId, patch);
}

export function setDevicesView(
  serverId: string,
  view: Partial<Pick<HostDevicesState, "query" | "filter" | "layout">>,
): void {
  patchHost(serverId, () => view);
}

export function useHostDevices<T>(serverId: string, select: (state: HostDevicesState) => T): T {
  return useRemoteDevicesStore(useShallow((store) => select(store.hosts[serverId] ?? EMPTY)));
}

export function useDeviceList(serverId: string): RemoteDeviceView[] {
  const devices = useHostDevices(serverId, (state) => state.devices);
  return useMemo(() => Object.values(devices), [devices]);
}

export function useDevice(serverId: string, key: string | null): RemoteDeviceView | null {
  return useRemoteDevicesStore((store) =>
    key ? (store.hosts[serverId]?.devices[key] ?? null) : null,
  );
}

// ── Sync ────────────────────────────────────────────────────────────────

function applyPush(serverId: string, type: string, payload: unknown): void {
  switch (type) {
    case "remote_devices.device.changed": {
      const { key, device } = payload as { key: string; device: RemoteDeviceView | null };
      patchHost(serverId, (state) => {
        const devices = { ...state.devices };
        if (device) devices[key] = device;
        else {
          delete devices[key];
          // Removing a host also removes its iPhones.
          for (const other of Object.keys(devices))
            if (other.startsWith(`${key}/`)) delete devices[other];
        }
        return { devices };
      });
      return;
    }
    case "remote_devices.pairing.changed": {
      const { offer } = payload as { offer: RemoteDevicePairingOffer };
      patchHost(serverId, (state) => ({ offers: { ...state.offers, [offer.offerId]: offer } }));
      return;
    }
    case "remote_devices.transfer.changed": {
      const { transfer } = payload as { transfer: RemoteDeviceTransfer };
      patchHost(serverId, (state) => ({
        transfers: { ...state.transfers, [transfer.transferId]: transfer },
      }));
      return;
    }
    case "remote_devices.activity.appended": {
      const { entry } = payload as { entry: RemoteDeviceActivity };
      patchHost(serverId, (state) => ({ activity: mergeActivity(state.activity, [entry]) }));
      return;
    }
  }
}

async function refresh(serverId: string, api: RemoteDevicesApi): Promise<void> {
  try {
    const [list, offers, transfers] = await Promise.all([
      api.call<{ devices: RemoteDeviceView[] }>("remote_devices.list.request"),
      api.call<{ offers: RemoteDevicePairingOffer[] }>("remote_devices.pairing.list.request"),
      api.call<{ transfers: RemoteDeviceTransfer[] }>("remote_devices.transfers.list.request"),
    ]);
    patchHost(serverId, () => ({
      loaded: true,
      error: null,
      devices: Object.fromEntries(list.devices.map((device) => [device.key, device])),
      offers: Object.fromEntries(offers.offers.map((offer) => [offer.offerId, offer])),
      transfers: Object.fromEntries(
        transfers.transfers.map((transfer) => [transfer.transferId, transfer]),
      ),
    }));
  } catch (error) {
    patchHost(serverId, () => ({ loaded: true, error: errorMessage(error) }));
  }
}

const syncs = new Map<string, { api: RemoteDevicesApi; refs: number; stop: () => void }>();

function acquireSync(serverId: string, api: RemoteDevicesApi): () => void {
  const id = serverId;
  let sync = syncs.get(id);
  if (sync && sync.api !== api) {
    sync.stop();
    syncs.delete(id);
    sync = undefined;
  }
  if (!sync) {
    const stop = api.subscribe((message) => applyPush(serverId, message.type, message.payload));
    sync = { api, refs: 0, stop };
    syncs.set(id, sync);
  }
  sync.refs += 1;
  const held = sync;
  return () => {
    held.refs -= 1;
    if (held.refs === 0 && syncs.get(id) === held) {
      held.stop();
      syncs.delete(id);
    }
  };
}

/**
 * Keeps this host's device list current while a Devices surface is mounted: one list fetch per
 * (re)connection, then pushes. Returns the API, or null while the host has no client.
 */
export function useRemoteDevicesSync(serverId: string, enabled: boolean): RemoteDevicesApi | null {
  const client = useHostRuntimeClient(serverId);
  const connected = useHostRuntimeIsConnected(serverId);
  const api = useMemo(
    () => (client && enabled ? remoteDevicesApiFor(client) : null),
    [client, enabled],
  );
  useEffect(() => {
    if (!api) return undefined;
    return acquireSync(serverId, api);
  }, [api, serverId]);
  useEffect(() => {
    if (!api || !connected) return;
    void refresh(serverId, api);
  }, [api, connected, serverId]);
  return api;
}

export function refreshDevices(serverId: string, api: RemoteDevicesApi): Promise<void> {
  return refresh(serverId, api);
}

export function storeOffer(serverId: string, offer: RemoteDevicePairingOffer): void {
  patchHost(serverId, (state) => ({ offers: { ...state.offers, [offer.offerId]: offer } }));
}

export function storeTransfer(serverId: string, transfer: RemoteDeviceTransfer): void {
  patchHost(serverId, (state) => ({
    transfers: { ...state.transfers, [transfer.transferId]: transfer },
  }));
}

export function storeActivity(serverId: string, entries: RemoteDeviceActivity[]): void {
  patchHost(serverId, (state) => ({ activity: mergeActivity(state.activity, entries) }));
}
