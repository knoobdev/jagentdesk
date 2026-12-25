import {
  BUILTIN_PLUGIN_MANIFESTS,
  BUILTIN_PLUGIN_FEATURES,
  builtinPluginCascade,
  type BuiltinPluginId,
  type BuiltinPluginListItem,
  type BuiltinPluginManifest,
} from "@jagentdesk/protocol/builtin-plugins";
import type { HostCapabilities, HostCapabilityId } from "@jagentdesk/protocol/host-capabilities";
import type { DaemonConfigStore } from "../../daemon-config-store.js";

export class BuiltinPluginError extends Error {
  constructor(
    readonly code: "plugin_dependency" | "plugin_unavailable" | "plugin_disabled",
    message: string,
  ) {
    super(message);
  }
}

/** One sentence per reason, so joined reasons read as separate sentences. */
function asSentence(reason: string): string {
  const trimmed = reason.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/**
 * Why a built-in with host capabilities cannot run on this host, or null when it can. Only an OS
 * that runs none of them makes it unavailable: a missing tool leaves the plugin on and listed,
 * and its page says what to install (spec 24.2: a capability counts unless its OS cannot run it;
 * spec 26 / ADR-0085: Sideload signs IPAs and manages Apple IDs without go-ios or adb). Host
 * probes publish an empty snapshot while checking, so an unsettled result never counts.
 */
export function hostCapabilitiesUnavailableReason(
  ids: readonly HostCapabilityId[] | undefined,
  capabilities: HostCapabilities | null,
): string | null {
  if (!ids?.length) return null;
  const settled = ids.flatMap((id) => {
    const capability = capabilities?.[id];
    return capability ? [capability] : [];
  });
  if (settled.length < ids.length) return null;
  if (settled.some(({ state }) => state !== "unsupported_os")) return null;
  const reasons = settled.map(({ reason }) => reason.trim()).filter(Boolean);
  return reasons.length ? reasons.map(asSentence).join(" ") : "This host's OS cannot run it.";
}

/** Whether a listed built-in is on: enabled, available, and every built-in it requires is on. */
function enabledIn(entries: readonly BuiltinPluginListItem[], id: BuiltinPluginId): boolean {
  const entry = entries.find((plugin) => plugin.id === id);
  return (
    entry !== undefined &&
    entry.enabled &&
    entry.available &&
    entry.requires.every((required) => enabledIn(entries, required))
  );
}

export interface BuiltinPluginLifecycle {
  start(): void | Promise<void>;
  stop(): void | Promise<void>;
}

/** State and lifecycle for the static feature entries in BuiltinPluginLoader. */
export class BuiltinPluginState {
  private readonly unavailable = new Map<BuiltinPluginId, string>();
  private capabilities: HostCapabilities | null = null;
  private readonly lifecycles = new Map<BuiltinPluginId, BuiltinPluginLifecycle>();
  private readonly running = new Set<BuiltinPluginId>();
  private readonly listeners = new Set<() => void>();
  private pending = Promise.resolve();
  private readonly agentSnapshots = new Map<string, ReadonlySet<BuiltinPluginId>>();

  constructor(
    private readonly config: Pick<DaemonConfigStore, "get" | "patch" | "onFieldChange">,
    readonly manifests: readonly BuiltinPluginManifest[] = BUILTIN_PLUGIN_MANIFESTS,
  ) {
    config.onFieldChange("builtinPlugins", () => {
      for (const listener of this.listeners) listener();
    });
  }

  list(): BuiltinPluginListItem[] {
    const entries = this.manifests.map((manifest): BuiltinPluginListItem => {
      const hostReason = hostCapabilitiesUnavailableReason(
        manifest.hostCapabilities,
        this.capabilities,
      );
      const unavailableReason = this.unavailable.get(manifest.id) ?? hostReason ?? undefined;
      const available = unavailableReason === undefined;
      return {
        ...manifest,
        requires: [...manifest.requires],
        enabled:
          this.config.get().builtinPlugins?.[manifest.id]?.enabled ?? manifest.defaultEnabled,
        available,
        ...(unavailableReason ? { unavailableReason } : {}),
      };
    });
    // A missing dependency's host capability also makes its dependents unavailable. A pass that
    // changes nothing leaves every later pass unchanged too.
    for (let pass = 0; pass < entries.length; pass++) {
      let changed = false;
      for (const entry of entries) {
        const missing = entries.find(
          (required) => entry.requires.includes(required.id) && !required.available,
        );
        if (missing) {
          const reason = `Requires ${missing.name}: ${missing.unavailableReason}`;
          changed ||= entry.available || entry.unavailableReason !== reason;
          entry.available = false;
          entry.unavailableReason = reason;
        }
      }
      if (!changed) break;
    }
    return entries;
  }

  async setAvailability(id: BuiltinPluginId, reason: string | null): Promise<void> {
    const change = this.pending.then(async () => {
      const previous = this.unavailable.get(id);
      if (reason === null) this.unavailable.delete(id);
      else this.unavailable.set(id, reason);
      if (previous !== this.unavailable.get(id)) {
        await this.reconcile();
        for (const listener of this.listeners) listener();
      }
      return undefined;
    });
    this.pending = change.catch(() => {});
    await change;
  }

  isEnabled(id: BuiltinPluginId): boolean {
    return enabledIn(this.list(), id);
  }

  /**
   * The set one agent runtime opened with. Stateless HTTP MCP requests read it, so a runtime's
   * tool list stays the one it was given; `adoptForAgent` moves it to the host's current set
   * right before the agent's next launch (spec 04 §27b.1).
   */
  forAgent(agentId?: string): ReadonlySet<BuiltinPluginId> {
    if (agentId) {
      const existing = this.agentSnapshots.get(agentId);
      if (existing) return existing;
    }
    const snapshot = this.current();
    if (agentId) this.agentSnapshots.set(agentId, snapshot);
    return snapshot;
  }

  /** Built-ins on for this host right now. */
  current(): ReadonlySet<BuiltinPluginId> {
    const entries = this.list();
    return new Set(
      this.manifests.filter((entry) => enabledIn(entries, entry.id)).map((entry) => entry.id),
    );
  }

  adoptForAgent(agentId: string): ReadonlySet<BuiltinPluginId> {
    const snapshot = this.current();
    this.agentSnapshots.set(agentId, snapshot);
    return snapshot;
  }

  forgetAgent(agentId: string): void {
    this.agentSnapshots.delete(agentId);
  }

  /** Built every `server_info`: one listing for all flags, not one per flag and dependency. */
  featureFlags(): Record<string, boolean> {
    const entries = this.list();
    return Object.fromEntries(
      this.manifests.flatMap(({ id }) =>
        BUILTIN_PLUGIN_FEATURES[id].map((flag) => [flag, enabledIn(entries, id)]),
      ),
    );
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async registerLifecycle(id: BuiltinPluginId, lifecycle: BuiltinPluginLifecycle): Promise<void> {
    // Host capability probes can settle while an asynchronous plugin is starting.
    // Share their queue so the same source cannot be published twice before running is set.
    const change = this.pending.then(async () => {
      this.lifecycles.set(id, lifecycle);
      await this.reconcile();
      return undefined;
    });
    this.pending = change.catch(() => {});
    await change;
  }

  /** Lists again after each start or stop, which can change what the listing reads. */
  private async reconcile(): Promise<void> {
    let entries = this.list();
    for (const manifest of this.manifests.toReversed()) {
      if (this.running.has(manifest.id) && !enabledIn(entries, manifest.id)) {
        this.running.delete(manifest.id);
        await this.lifecycles.get(manifest.id)?.stop();
        entries = this.list();
      }
    }
    for (const manifest of this.manifests) {
      if (
        !this.running.has(manifest.id) &&
        enabledIn(entries, manifest.id) &&
        this.lifecycles.has(manifest.id)
      ) {
        await this.lifecycles.get(manifest.id)?.start();
        this.running.add(manifest.id);
        entries = this.list();
      }
    }
  }

  async setCapabilities(capabilities: HostCapabilities): Promise<void> {
    const change = this.pending.then(async () => {
      this.capabilities = capabilities;
      await this.reconcile();
      for (const listener of this.listeners) listener();
      return undefined;
    });
    this.pending = change.catch(() => {});
    await change;
  }

  async set(
    id: BuiltinPluginId,
    enabled: boolean,
    cascade = false,
  ): Promise<BuiltinPluginListItem[]> {
    const change = this.pending.then(async () => {
      const entries = this.list();
      const target = entries.find((entry) => entry.id === id);
      if (!target) throw new Error(`Unknown built-in plugin: ${id}`);
      const related = builtinPluginCascade(entries, id, enabled);
      if (related.length && !cascade)
        throw new BuiltinPluginError(
          "plugin_dependency",
          `Also turn ${enabled ? "on" : "off"} ${related.map((required) => entries.find((entry) => entry.id === required)!.name).join(", ")}?`,
        );
      const ids = [id, ...related];
      if (enabled) {
        const unavailable = entries.find((entry) => ids.includes(entry.id) && !entry.available);
        if (unavailable)
          throw new BuiltinPluginError(
            "plugin_unavailable",
            `${unavailable.name}: ${unavailable.unavailableReason}`,
          );
      }
      this.config.patch({
        builtinPlugins: Object.fromEntries(ids.map((pluginId) => [pluginId, { enabled }])),
      });
      await this.reconcile();
      // Source plugins publish their accounts during startup, after the config-change event.
      for (const listener of this.listeners) listener();
      return this.list();
    });
    this.pending = change.then(
      () => undefined,
      () => undefined,
    );
    return change;
  }
}
