// Interop fixture: the TypeScript daemon side of the relay endpoint security
// (packages/relay/dist) on a loopback WebSocket, echoing every application
// frame back. The Kotlin test (core InteropTest) dials it as the device agent would dial the relay.
import { WebSocketServer } from "ws";
import { generateKeyPair, exportPublicKey, openDaemonSecureChannel } from "@jagentdesk/relay/e2ee";

const keyPair = generateKeyPair();
const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
wss.on("listening", () => {
  process.stdout.write(
    JSON.stringify({
      port: wss.address().port,
      daemonPublicKeyB64: exportPublicKey(keyPair.publicKey),
    }) + "\n",
  );
});
wss.on("connection", (ws) => {
  const transport = {
    send: (data) => ws.send(data),
    close: (code, reason) => ws.close(code, reason),
    onmessage: null,
    onclose: null,
    onerror: null,
  };
  ws.on("message", (data, isBinary) => {
    const payload = isBinary
      ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
      : data.toString("utf8");
    transport.onmessage?.({ data: payload, isBinary });
  });
  ws.on("close", (code, reason) => transport.onclose?.(code, reason.toString()));
  let channel;
  openDaemonSecureChannel(transport, {
    daemonKeyPair: keyPair,
    minimumMode: "protected",
    events: {
      onmessage: (data) => void channel?.send(data),
    },
  }).then((c) => {
    channel = c;
    return c;
  });
});
