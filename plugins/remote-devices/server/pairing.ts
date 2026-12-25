// Device pairing offers (docs/remote-devices-protocol.md § Pairing): link/QR + setup code, the
// 6-digit SAS of spec 05.3.4 on both screens, device owner confirm + app approve. No trust record
// exists before both sides accepted.
import { randomBytes, randomInt } from "node:crypto";
import { createPairingEphemeral, derivePairingSas, pairingBase64Url } from "@jagentdesk/relay/e2ee";
import {
  DEVICE_PAIRING_LINK_PREFIX,
  DEVICE_PAIRING_OFFER_TTL_MS,
  DEVICE_PROTOCOL_VERSION,
  type DeviceInfo,
  type DevicePairingOffer,
  type DevicePolicy,
} from "@jagentdesk/protocol/remote-devices/wire";
import type { Logger } from "pino";
import type { DeviceLink } from "./device-link.js";

const CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const MAX_OPEN_OFFERS = 8;

export type PairingState = "waiting" | "comparing" | "completed" | "cancelled";

/** What the app shows for one offer (`remote_devices.pairing.changed`). */
export interface PairingView {
  offerId: string;
  state: PairingState;
  link: string;
  /** Setup code `ABCD-EFGH`; null when the relay did not accept it (link and QR still work). */
  setupCode: string | null;
  expiresAt: number;
  /** The 6 digits, once a device is comparing. */
  code?: string;
  device?: DeviceInfo;
  reason?: string;
  deviceId?: string;
}

interface Offer {
  view: PairingView;
  secretKey: Uint8Array;
  timer: ReturnType<typeof setTimeout>;
  link?: DeviceLink;
  publicKey?: string;
  policy?: DevicePolicy;
  deviceConfirmed: boolean;
  appApproved: boolean;
}

export interface PairingContext {
  serverId: string;
  daemonPublicKeyB64: string;
  hostName: string;
  relay: { endpoint: string; useTls: boolean } | null;
}

export interface CompletedPairing {
  link: DeviceLink;
  publicKey: string;
  info: DeviceInfo;
  policy: DevicePolicy;
  /** Fills in the device id and sends `device.pair.result ok`. */
  finish(deviceId: string): void;
}

export interface PairingDeps {
  context(): PairingContext;
  logger: Logger;
  changed(view: PairingView): void;
  completed(pairing: CompletedPairing): void;
  /** Publishes a setup code on the relay; resolves false when it is taken or unreachable. */
  publishCode?(
    relay: { endpoint: string; useTls: boolean },
    code: string,
    link: string,
    expiresAt: number,
  ): Promise<boolean>;
}

function relayHttpBase(relay: { endpoint: string; useTls: boolean }): string {
  return `${relay.useTls ? "https" : "http"}://${relay.endpoint}`;
}

export async function publishSetupCode(
  relay: { endpoint: string; useTls: boolean },
  code: string,
  link: string,
  expiresAt: number,
): Promise<boolean> {
  try {
    const response = await fetch(`${relayHttpBase(relay)}/device-pair/${code}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ link, expiresAt }),
      signal: AbortSignal.timeout(10_000),
    });
    return response.status === 204;
  } catch {
    return false;
  }
}

function newSetupCode(): string {
  let code = "";
  for (let i = 0; i < 8; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

export function formatSetupCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

export class DevicePairing {
  private readonly offers = new Map<string, Offer>();

  constructor(private readonly deps: PairingDeps) {}

  async createOffer(): Promise<PairingView> {
    const context = this.deps.context();
    if (!context.relay) throw new Error("Turn on the relay to add devices");
    const open = [...this.offers.values()].filter((offer) => offer.view.state === "waiting");
    if (open.length >= MAX_OPEN_OFFERS) throw new Error("Too many open device offers");
    const ephemeral = createPairingEphemeral();
    const expiresAt = Date.now() + DEVICE_PAIRING_OFFER_TTL_MS;
    const offer: DevicePairingOffer = {
      v: 1,
      serverId: context.serverId,
      daemonPublicKeyB64: context.daemonPublicKeyB64,
      relay: context.relay,
      pk: ephemeral.publicKey,
      expiresAt,
      hostName: context.hostName,
    };
    const link = `${DEVICE_PAIRING_LINK_PREFIX}${Buffer.from(JSON.stringify(offer)).toString("base64url")}`;
    const publish = this.deps.publishCode ?? publishSetupCode;
    let setupCode: string | null = null;
    for (let attempt = 0; attempt < 3 && !setupCode; attempt++) {
      const code = newSetupCode();
      if (await publish(context.relay, code, link, expiresAt)) setupCode = formatSetupCode(code);
    }
    const timer = setTimeout(
      () => this.end(ephemeral.publicKey, "expired"),
      DEVICE_PAIRING_OFFER_TTL_MS,
    );
    timer.unref?.();
    const view: PairingView = {
      offerId: ephemeral.publicKey,
      state: "waiting",
      link,
      setupCode,
      expiresAt,
    };
    this.offers.set(view.offerId, {
      view,
      secretKey: ephemeral.secretKey,
      timer,
      deviceConfirmed: false,
      appApproved: false,
    });
    this.deps.logger.info({ setupCode: setupCode !== null }, "remote_device_offer_created");
    this.deps.changed({ ...view });
    return { ...view };
  }

  list(): PairingView[] {
    // Views are replaced, never mutated, so handing out the current objects is safe.
    return [...this.offers.values()].map((offer) => offer.view);
  }

  /** `device.pair.hello` on a fresh device socket. Returns false when the offer is unusable. */
  hello(
    link: DeviceLink,
    hello: {
      protocolVersion: number;
      pk: string;
      pkClient: string;
      nonceClient: string;
      publicKey: string;
      info: DeviceInfo;
      policy: DevicePolicy;
    },
  ): void {
    const offer = this.offers.get(hello.pk);
    const fail = (reason: string) => {
      void link
        .sendJson({ type: "device.pair.result", ok: false, reason })
        .catch(() => {})
        .finally(() => link.close(1008, "Pairing failed"));
    };
    if (!offer || offer.view.state === "cancelled" || offer.view.state === "completed")
      return fail(offer ? (offer.view.reason ?? "expired") : "unknown_offer");
    if (offer.view.state !== "waiting") return fail("in_use");
    if (hello.protocolVersion !== DEVICE_PROTOCOL_VERSION) return fail("protocol_version");
    const nonceHost = pairingBase64Url(randomBytes(32));
    let code: string;
    try {
      code = derivePairingSas(
        offer.secretKey,
        hello.pkClient,
        hello.nonceClient,
        nonceHost,
        hello.pkClient,
        offer.view.offerId,
      );
    } catch {
      return fail("bad_key");
    }
    offer.link = link;
    offer.publicKey = hello.publicKey;
    offer.policy = hello.policy;
    offer.view = { ...offer.view, state: "comparing", code, device: hello.info };
    link.onClose(() => {
      if (this.offers.get(hello.pk) === offer && offer.view.state === "comparing")
        this.end(hello.pk, "connection_lost");
    });
    void link
      .sendJson({ type: "device.pair.challenge", pk: offer.view.offerId, nonceHost })
      .catch(() => {});
    this.deps.logger.info({ platform: hello.info.platform }, "remote_device_pairing_comparing");
    this.deps.changed({ ...offer.view });
  }

  /** `device.pair.confirm` from the device owner. */
  deviceConfirm(link: DeviceLink, pk: string, accepted: boolean): void {
    const offer = this.offers.get(pk);
    if (!offer || offer.link !== link || offer.view.state !== "comparing") return;
    if (!accepted) return this.end(pk, "cancelled");
    offer.deviceConfirmed = true;
    this.maybeComplete(offer);
  }

  /** The person approved (or declined) in the app. */
  approve(offerId: string, accepted: boolean): PairingView {
    const offer = this.offers.get(offerId);
    if (!offer) throw new Error("This device offer has expired");
    if (offer.view.state !== "comparing") throw new Error("No device is waiting for approval");
    if (!accepted) {
      this.end(offerId, "declined");
      return { ...offer.view };
    }
    offer.appApproved = true;
    this.maybeComplete(offer);
    return { ...offer.view };
  }

  cancel(offerId: string): void {
    this.end(offerId, "host_cancelled");
  }

  stop(): void {
    for (const offerId of this.offers.keys()) this.end(offerId, "daemon_stopped");
  }

  private maybeComplete(offer: Offer): void {
    if (!offer.deviceConfirmed || !offer.appApproved || !offer.link || !offer.publicKey) return;
    const link = offer.link;
    clearTimeout(offer.timer);
    this.deps.completed({
      link,
      publicKey: offer.publicKey,
      info: offer.view.device!,
      policy: offer.policy!,
      finish: (deviceId) => {
        offer.view = { ...offer.view, state: "completed", deviceId };
        void link.sendJson({ type: "device.pair.result", ok: true, deviceId }).catch(() => {});
        this.deps.logger.info({ deviceId }, "remote_device_paired");
        this.deps.changed({ ...offer.view });
        setTimeout(() => this.offers.delete(offer.view.offerId), 60_000).unref?.();
      },
    });
  }

  private end(offerId: string, reason: string): void {
    const offer = this.offers.get(offerId);
    if (!offer || offer.view.state === "cancelled" || offer.view.state === "completed") {
      this.offers.delete(offerId);
      return;
    }
    clearTimeout(offer.timer);
    offer.view = { ...offer.view, state: "cancelled", reason };
    const link = offer.link;
    if (link?.isOpen) {
      void link
        .sendJson({ type: "device.pair.result", ok: false, reason })
        .catch(() => {})
        .finally(() => link.close(1008, "Pairing ended"));
    }
    this.deps.logger.info({ reason }, "remote_device_pairing_ended");
    this.deps.changed({ ...offer.view });
    setTimeout(() => this.offers.delete(offerId), 60_000).unref?.();
  }
}
