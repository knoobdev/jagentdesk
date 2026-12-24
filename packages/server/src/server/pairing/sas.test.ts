import { afterEach, expect, test } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionOutboundMessage } from "@jagentdesk/protocol/messages";
import { SasPairing, ephemeralKey, sasCode } from "./sas.js";
import { createPairedDeviceStore } from "./paired-devices.js";
import { exportDevicePublicKey, generateDeviceKeyPair } from "./device-signature-crypto.js";
const homes: string[] = [];
afterEach(async () => {
  for (const home of homes.splice(0)) await rm(home, { recursive: true, force: true });
});
test.each(["desktop", "mobile", "daemon"] as const)(
  "%s: both peers derive the same SAS and neither single confirmation grants trust",
  async (kind) => {
    const home = await mkdtemp(join(tmpdir(), "jad-sas-"));
    homes.push(home);
    const devices = createPairedDeviceStore({ jagentdeskHome: home });
    const events: SessionOutboundMessage[] = [];
    const sas = new SasPairing(devices, (message) => {
      events.push(message);
    });
    const offer = sas.begin({ serverId: "server", host: "", ip: "127.0.0.1", port: 8765 });
    const messages: string[] = [];
    const socket = {
      send(data: string) {
        messages.push(data);
      },
      close() {},
    };
    const client = ephemeralKey();
    const pk = client.publicKey.toString("base64url");
    const nonce = Buffer.alloc(32, 9).toString("base64url");
    const device = generateDeviceKeyPair();
    expect(
      sas.handle(
        socket,
        {
          type: "pair_hello",
          pk: offer.pk,
          pk_client: pk,
          nonce_client: nonce,
          publicKeyEd25519: exportDevicePublicKey(device.publicKey),
          kind,
          label: "A",
        },
        "node-a",
      ),
    ).toBe(true);
    const challenge = JSON.parse(messages[0]!);
    const event = events.find(
      (message) => message.type === "pairing.sas.changed" && message.payload.state === "comparing",
    );
    expect(event).toMatchObject({
      payload: {
        code: sasCode(client.privateKey, offer.pk, nonce, challenge.nonce_host, pk, offer.pk),
      },
    });
    sas.confirm(offer.pk, true);
    expect(devices.list()).toEqual([]);
    sas.handle(socket, { type: "pair_confirm", pk: offer.pk, accepted: true });
    expect(devices.list()).toEqual([expect.objectContaining({ kind, tailnetNodeId: "node-a" })]);
    sas.cancel();
  },
);

// ADR-0095 §7, spec 07 §5.10, A39.18.
test("a host-link attempt refuses a phone or desktop and still admits the daemon it was opened for", async () => {
  const home = await mkdtemp(join(tmpdir(), "jad-sas-"));
  homes.push(home);
  const devices = createPairedDeviceStore({ jagentdeskHome: home });
  const events: SessionOutboundMessage[] = [];
  const sas = new SasPairing(devices, (message) => {
    events.push(message);
  });
  const offer = sas.begin(
    { serverId: "server", host: "", ip: "127.0.0.1", port: 8765 },
    "host-link",
  );
  function hello(kind: "desktop" | "mobile" | "daemon") {
    const messages: string[] = [];
    let closed = false;
    const socket = {
      send(data: string) {
        messages.push(data);
      },
      close() {
        closed = true;
      },
    };
    const client = ephemeralKey();
    sas.handle(socket, {
      type: "pair_hello",
      pk: offer.pk,
      pk_client: client.publicKey.toString("base64url"),
      nonce_client: Buffer.alloc(32, 7).toString("base64url"),
      publicKeyEd25519: exportDevicePublicKey(generateDeviceKeyPair().publicKey),
      kind,
      label: kind,
    });
    return { socket, messages, closed: () => closed };
  }
  for (const kind of ["mobile", "desktop"] as const) {
    const refused = hello(kind);
    expect(JSON.parse(refused.messages[0]!)).toMatchObject({
      type: "pair_error",
      code: "pairing_bad_key",
      reason: "bad_key",
    });
    expect(refused.closed()).toBe(true);
  }
  expect(events.some((message) => message.type === "pairing.sas.changed")).toBe(false);
  expect(devices.list()).toEqual([]);

  const daemon = hello("daemon");
  expect(JSON.parse(daemon.messages[0]!)).toMatchObject({ type: "pair_challenge" });
  expect(events).toContainEqual(
    expect.objectContaining({
      payload: expect.objectContaining({ kind: "daemon", state: "comparing" }),
    }),
  );
  sas.confirm(offer.pk, true);
  sas.handle(daemon.socket, { type: "pair_confirm", pk: offer.pk, accepted: true });
  expect(devices.list()).toEqual([expect.objectContaining({ kind: "daemon" })]);
});

test("an attempt without a purpose, or with an unknown one, admits any kind as before", async () => {
  const home = await mkdtemp(join(tmpdir(), "jad-sas-"));
  homes.push(home);
  const devices = createPairedDeviceStore({ jagentdeskHome: home });
  const sas = new SasPairing(devices, () => {});
  for (const purpose of [undefined, "something-else"]) {
    const offer = sas.begin({ serverId: "server", host: "", ip: "127.0.0.1", port: 8765 }, purpose);
    const messages: string[] = [];
    sas.handle(
      { send: (data: string) => messages.push(data), close() {} },
      {
        type: "pair_hello",
        pk: offer.pk,
        pk_client: ephemeralKey().publicKey.toString("base64url"),
        nonce_client: Buffer.alloc(32, 5).toString("base64url"),
        publicKeyEd25519: exportDevicePublicKey(generateDeviceKeyPair().publicKey),
        kind: "mobile",
        label: "Phone",
      },
    );
    expect(JSON.parse(messages[0]!)).toMatchObject({ type: "pair_challenge" });
    sas.cancel();
  }
});
