import { describe, expect, it } from "vitest";
import type { TailscaleHostStatus } from "@jagentdesk/protocol/host-tsnet";
import { hostTailscaleStrings } from "@/i18n/resources/host-tailscale";
import type { ConfirmDialogInput } from "@/utils/confirm-dialog";
import {
  buildTailscaleSectionModel,
  isTailscaleSwitchOn,
  runTailscaleHostAction,
  runTailscaleSwitch,
  type TailscaleActionDeps,
  type TailscaleHostAction,
  type TailscaleSwitchDeps,
} from "./host-tailscale-model";

const RUNNING: TailscaleHostStatus = {
  state: "running",
  nodeName: "workstation",
  nodeStableId: "nStable1",
  magicDnsName: "workstation.example-tailnet.ts.net",
  magicDnsEnabled: true,
  tailnetName: "owner@example.test",
  tailnetIps: ["100.64.0.7", "fd7a:115c:a1e0::7"],
  port: 6768,
  account: "owner@example.test",
};

function lookup(key: string): string {
  const value = key
    .split(".")
    .slice(1)
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      hostTailscaleStrings,
    );
  if (typeof value !== "string") throw new Error(`missing string ${key}`);
  return value;
}

describe("buildTailscaleSectionModel (spec 15.12.2)", () => {
  const table: Array<[string, string, string, string, string | null]> = [
    [
      "signed_out",
      "Signed out",
      "muted",
      "Sign in to Tailscale so other devices can reach this workstation.",
      "sign_in",
    ],
    [
      "needs_login",
      "Waiting for sign-in",
      "muted",
      "Finish signing in from the browser window that just opened.",
      "cancel",
    ],
    ["starting", "Starting", "muted", "Connecting to your tailnet.", null],
    ["running", "Running", "success", "This host is reachable at the address below.", "sign_out"],
    [
      "needs_machine_auth",
      "Waiting for approval",
      "muted",
      "Your Tailscale admin has to approve this machine before it can join the tailnet.",
      "sign_out",
    ],
    [
      "stopped",
      "Stopped",
      "error",
      "Tailscale is signed in but turned off for this host.",
      "start",
    ],
  ];

  it.each(table)("%s → one chip, one hint, one button", (state, chip, variant, hint, action) => {
    const model = buildTailscaleSectionModel({ ...RUNNING, state });
    expect(model).not.toBeNull();
    expect(lookup(model!.chipKey)).toBe(chip);
    expect(model!.chipVariant).toBe(variant);
    expect(lookup(model!.hintKey)).toBe(hint);
    expect(model!.action).toBe(action);
  });

  it("no state shows both Sign in and Sign out, and starting has no button", () => {
    const actions = table.map(([state]) => buildTailscaleSectionModel({ state })!.action);
    for (const action of actions) {
      expect(action === "sign_in" && action === ("sign_out" as TailscaleHostAction)).toBe(false);
    }
    expect(buildTailscaleSectionModel({ state: "starting" })!.action).toBeNull();
  });

  it("shows no empty info rows while signed out, signing in or starting", () => {
    for (const state of ["signed_out", "needs_login", "starting"]) {
      expect(buildTailscaleSectionModel({ ...RUNNING, state })!.rows).toEqual([]);
    }
  });

  it("running lists the five rows with the IPv4 tailnet address and its port", () => {
    expect(buildTailscaleSectionModel(RUNNING)!.rows).toEqual([
      { id: "nodeName", value: "workstation", copyable: false },
      { id: "magicDnsName", value: "workstation.example-tailnet.ts.net", copyable: true },
      { id: "tailnetAddress", value: "100.64.0.7:6768", copyable: true },
      { id: "tailnet", value: "owner@example.test", copyable: false },
      { id: "account", value: "owner@example.test", copyable: false },
    ]);
  });

  it("a stopped node shows only the rows it has values for", () => {
    const model = buildTailscaleSectionModel({
      state: "stopped",
      nodeName: "workstation",
      tailnetName: "example.test",
      account: "owner@example.test",
    });
    expect(model!.rows.map((row) => row.id)).toEqual(["nodeName", "tailnet", "account"]);
  });

  it("MagicDNS off reads as a line, not an empty name", () => {
    const model = buildTailscaleSectionModel({
      ...RUNNING,
      magicDnsEnabled: false,
      magicDnsName: null,
    });
    expect(model!.rows.find((row) => row.id === "magicDnsName")).toEqual({
      id: "magicDnsName",
      value: "",
      magicDnsOff: true,
      copyable: false,
    });
  });

  it("the remote-access line shows in every state but running", () => {
    for (const [state] of table) {
      expect(buildTailscaleSectionModel({ state })!.showRemoteUnavailable).toBe(
        state !== "running",
      );
    }
    expect(hostTailscaleStrings.remoteUnavailable).toBe(
      "Remote access is unavailable. The app on this machine still works.",
    );
  });

  it("a node removed from the tailnet gets its own hint and Sign in (15.12.5)", () => {
    const model = buildTailscaleSectionModel({ state: "needs_login", nodeRemoved: true });
    expect(lookup(model!.hintKey)).toBe(
      "This machine was removed from your tailnet. Sign in again to rejoin.",
    );
    expect(model!.action).toBe("sign_in");
  });

  it("a state from a newer daemon renders nothing instead of guessing", () => {
    expect(buildTailscaleSectionModel({ state: "in_use_other_user" })).toBeNull();
  });
});

function fakeDeps(overrides: Partial<TailscaleActionDeps> = {}) {
  const calls: string[] = [];
  const dialogs: ConfirmDialogInput[] = [];
  const deps: TailscaleActionDeps = {
    client: {
      loginTailscaleHost: async () => {
        calls.push("rpc:login");
        return { state: "starting" };
      },
      logoutTailscaleHost: async () => {
        calls.push("rpc:logout");
        return { state: "signed_out" };
      },
    },
    isLocalDesktopHost: true,
    hostLabel: "Studio Mac",
    t: (key, options) =>
      lookup(key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(options?.[name] ?? "")),
    confirm: async (input) => {
      dialogs.push(input);
      calls.push("confirm");
      return true;
    },
    openSignInScreen: () => calls.push("open:sign-in-screen"),
    setTailnetMode: async (mode) => {
      calls.push(`tailnet-mode:${mode}`);
    },
    clearDesktopAuthKey: async () => {
      calls.push("desktop:clear-auth-key");
    },
    ...overrides,
  };
  return { deps, calls, dialogs };
}

describe("runTailscaleHostAction (spec 15.12.3)", () => {
  it("Sign out asks first, signs out, and keeps the desktop signed out on its next launch", async () => {
    const { deps, calls, dialogs } = fakeDeps();
    await expect(runTailscaleHostAction("sign_out", deps)).resolves.toBe("done");
    expect(calls).toEqual(["confirm", "rpc:logout", "tailnet-mode:off", "desktop:clear-auth-key"]);
    expect(dialogs).toEqual([
      {
        title: "Sign out of Tailscale?",
        message:
          "Studio Mac leaves your tailnet and cannot be reached from your other devices until you sign in again. Paired devices stay paired.",
        confirmLabel: "Sign out",
        cancelLabel: "Cancel",
        destructive: true,
      },
    ]);
  });

  it("cancelling the dialog sends nothing", async () => {
    const { deps, calls } = fakeDeps({
      confirm: async () => false,
    });
    await expect(runTailscaleHostAction("sign_out", deps)).resolves.toBe("cancelled");
    expect(calls).toEqual([]);
  });

  it("Sign in on the desktop's own host opens the first-run sign-in screen", async () => {
    const { deps, calls } = fakeDeps();
    await expect(runTailscaleHostAction("sign_in", deps)).resolves.toBe("opened_sign_in");
    expect(calls).toEqual(["open:sign-in-screen"]);
  });

  it("Start starts the node and turns the desktop's tailnet back on", async () => {
    const { deps, calls } = fakeDeps();
    await runTailscaleHostAction("start", deps);
    expect(calls).toEqual(["rpc:login", "tailnet-mode:tailnet"]);
  });

  it("Cancel abandons a sign-in without a dialog", async () => {
    const { deps, calls } = fakeDeps();
    await runTailscaleHostAction("cancel", deps);
    expect(calls).toEqual(["rpc:logout", "tailnet-mode:off", "desktop:clear-auth-key"]);
  });

  it("on another host the app only sends the request; the host decides", async () => {
    const { deps, calls } = fakeDeps({
      isLocalDesktopHost: false,
      client: {
        loginTailscaleHost: async () => {
          throw Object.assign(new Error("refused"), { code: "local_channel_required" });
        },
        logoutTailscaleHost: async () => {
          calls.push("rpc:logout");
          return { state: "signed_out" };
        },
      },
    });
    await expect(runTailscaleHostAction("sign_in", deps)).rejects.toMatchObject({
      code: "local_channel_required",
    });
    await runTailscaleHostAction("sign_out", deps);
    expect(calls).toEqual(["confirm", "rpc:logout"]);
  });
});

describe("Enable Tailscale switch (15.12, 2026-12-07)", () => {
  function switchDeps(overrides: Partial<TailscaleSwitchDeps> = {}) {
    const calls: string[] = [];
    const deps: TailscaleSwitchDeps = {
      client: {
        setTailscaleHostEnabled: async (enabled) => {
          calls.push(`rpc:set_enabled:${enabled}`);
          return { state: enabled ? "starting" : "stopped", enabled };
        },
      },
      status: RUNNING,
      isLocalDesktopHost: true,
      openSignInScreen: () => calls.push("open:sign-in-screen"),
      setTailnetMode: async (mode) => {
        calls.push(`tailnet-mode:${mode}`);
      },
      allowTailnetConnections: async () => {
        calls.push("connections:allow-tailnet");
      },
      ...overrides,
    };
    return { deps, calls };
  }

  it("shows the daemon's enabled flag, and falls back to the state for older daemons", () => {
    expect(isTailscaleSwitchOn({ state: "running", enabled: true })).toBe(true);
    expect(isTailscaleSwitchOn({ state: "stopped", enabled: false })).toBe(false);
    expect(isTailscaleSwitchOn({ state: "running" })).toBe(true);
    expect(isTailscaleSwitchOn({ state: "needs_login" })).toBe(true);
    expect(isTailscaleSwitchOn({ state: "stopped" })).toBe(false);
    expect(isTailscaleSwitchOn({ state: "signed_out" })).toBe(false);
  });

  it("off on the desktop's own host stops the node and keeps the next launch off", async () => {
    const { deps, calls } = switchDeps();
    await expect(runTailscaleSwitch(false, deps)).resolves.toBe("done");
    // No logout and no auth-key clearing: the login is kept for turning it back on.
    expect(calls).toEqual(["rpc:set_enabled:false", "tailnet-mode:off"]);
  });

  it("on starts the node, lets the Tailscale connection come back, and turns tailnet mode on", async () => {
    const { deps, calls } = switchDeps({ status: { state: "stopped", enabled: false } });
    await expect(runTailscaleSwitch(true, deps)).resolves.toBe("done");
    expect(calls).toEqual([
      "connections:allow-tailnet",
      "rpc:set_enabled:true",
      "tailnet-mode:tailnet",
    ]);
  });

  it("on with no login on the desktop's own host opens the sign-in screen", async () => {
    const { deps, calls } = switchDeps({ status: { state: "signed_out", enabled: false } });
    await expect(runTailscaleSwitch(true, deps)).resolves.toBe("opened_sign_in");
    expect(calls).toEqual(["connections:allow-tailnet", "open:sign-in-screen"]);
  });

  it("from another device the host's refusal comes back and nothing else changes", async () => {
    const { deps, calls } = switchDeps({
      isLocalDesktopHost: false,
      client: {
        setTailscaleHostEnabled: async () => {
          throw Object.assign(new Error("refused"), { code: "local_channel_required" });
        },
      },
    });
    await expect(runTailscaleSwitch(false, deps)).rejects.toMatchObject({
      code: "local_channel_required",
    });
    expect(calls).toEqual([]);
  });
});
