import { describe, expect, it } from "vitest";
import { describeTlsHint } from "./client.js";

// Paseo #11383: a bare host:port that answers HTTP 400 is usually a TLS endpoint.
describe("describeTlsHint", () => {
  it("suggests the TLS form for a bare host:port that returned HTTP 400", () => {
    expect(describeTlsHint("daemon.example.test:443", "Unexpected server response: 400")).toBe(
      "The endpoint returned HTTP 400 to a plaintext WebSocket request. If this endpoint uses TLS, use tcp://daemon.example.test:443?ssl=true.",
    );
  });

  it("stays quiet for other failures and explicit schemes", () => {
    expect(describeTlsHint("daemon.example.test:443", "connect ECONNREFUSED")).toBeNull();
    expect(
      describeTlsHint("tcp://daemon.example.test:443", "Unexpected server response: 400"),
    ).toBeNull();
    expect(describeTlsHint("unix:///tmp/d.sock", "Unexpected server response: 400")).toBeNull();
    expect(
      describeTlsHint("\\\\.\\pipe\\jagentdesk", "Unexpected server response: 400"),
    ).toBeNull();
  });
});
