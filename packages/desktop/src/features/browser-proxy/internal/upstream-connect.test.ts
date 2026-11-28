import net, { type AddressInfo, type Server } from "node:net";
import { afterEach, describe, expect, test } from "vitest";
import {
  connectThroughUpstream,
  parseUpstreamProxyServer,
  UpstreamConnectError,
} from "./upstream-connect.js";

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
});

async function listen(server: Server): Promise<number> {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}

async function exchange(socket: net.Socket, leftover: Buffer, payload: string): Promise<string> {
  const chunks: Buffer[] = [leftover];
  socket.on("data", (chunk: Buffer) => chunks.push(chunk));
  await new Promise<void>((resolve) => {
    socket.once("end", resolve);
    socket.end(payload);
  });
  return Buffer.concat(chunks).toString("utf8");
}

/** A minimal HTTP CONNECT proxy that records what it was asked and answers like the target. */
function startHttpConnectProxy(): { requests: string[]; server: Server } {
  const requests: string[] = [];
  const server = net.createServer((socket) => {
    let head = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf("\r\n\r\n");
      if (end === -1) return;
      socket.off("data", onData);
      const request = head.subarray(0, end).toString("latin1");
      requests.push(request);
      if (!request.includes("Proxy-Authorization: Basic dTpw")) {
        socket.end("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n");
        return;
      }
      socket.write("HTTP/1.1 200 Connection established\r\n\r\nEARLY:");
      socket.on("data", (body: Buffer) =>
        socket.end(Buffer.concat([Buffer.from("TARGET:"), body])),
      );
    };
    socket.on("data", onData);
  });
  return { requests, server };
}

/** Answers the first chunk with `prefix` + chunk and ends. */
function prefixEchoServer(prefix: string): Server {
  return net.createServer((socket) => {
    socket.once("data", (chunk: Buffer) => socket.end(Buffer.concat([Buffer.from(prefix), chunk])));
  });
}

/** SOCKS5 server with username/password auth; records what the client sent. */
function startSocks5Proxy(seen: { auth?: string; host?: string; port?: number }): Server {
  const handle = (socket: net.Socket, stage: { value: number }, chunk: Buffer): void => {
    if (stage.value === 0) {
      stage.value = 1;
      socket.write(Buffer.from([0x05, 0x02]));
    } else if (stage.value === 1) {
      const userLength = chunk[1]!;
      seen.auth = `${chunk.subarray(2, 2 + userLength).toString()}:${chunk.subarray(3 + userLength).toString()}`;
      stage.value = 2;
      socket.write(Buffer.from([0x01, 0x00]));
    } else if (stage.value === 2) {
      const nameLength = chunk[4]!;
      seen.host = chunk.subarray(5, 5 + nameLength).toString();
      seen.port = chunk.readUInt16BE(5 + nameLength);
      stage.value = 3;
      socket.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 0]));
    } else {
      socket.end(Buffer.concat([Buffer.from("SOCKS:"), chunk]));
    }
  };
  return net.createServer((socket) => {
    const stage = { value: 0 };
    socket.on("data", (chunk: Buffer) => handle(socket, stage, chunk));
  });
}

describe("upstream-connect", () => {
  test("parses http, https and socks5 profile proxies", () => {
    expect(parseUpstreamProxyServer("http://proxy.test:8080")).toEqual({
      scheme: "http",
      host: "proxy.test",
      port: 8080,
    });
    expect(parseUpstreamProxyServer("https://proxy.test")).toEqual({
      scheme: "https",
      host: "proxy.test",
      port: 443,
    });
    expect(parseUpstreamProxyServer("socks5://[::1]:1081")).toEqual({
      scheme: "socks5",
      host: "::1",
      port: 1081,
    });
    expect(parseUpstreamProxyServer("proxy.test:3128")).toEqual({
      scheme: "http",
      host: "proxy.test",
      port: 3128,
    });
    expect(() => parseUpstreamProxyServer("ftp://proxy.test")).toThrow(UpstreamConnectError);
  });

  test("tunnels through an HTTP proxy with CONNECT and the profile's credentials", async () => {
    const proxy = startHttpConnectProxy();
    const port = await listen(proxy.server);
    const { socket, leftover } = await connectThroughUpstream({
      host: "public.test",
      port: 443,
      proxy: { server: `http://127.0.0.1:${port}`, username: "u", password: "p" },
    });
    expect(await exchange(socket, leftover, "ping")).toBe("EARLY:TARGET:ping");
    expect(proxy.requests[0]).toContain("CONNECT public.test:443 HTTP/1.1");
  });

  test("fails with a not-allowed reply when the proxy rejects the credentials", async () => {
    const proxy = startHttpConnectProxy();
    const port = await listen(proxy.server);
    await expect(
      connectThroughUpstream({
        host: "public.test",
        port: 443,
        proxy: { server: `http://127.0.0.1:${port}`, username: "u", password: "wrong" },
      }),
    ).rejects.toMatchObject({ replyCode: 0x02 });
  });

  test("tunnels through a SOCKS5 proxy with username/password auth and a domain name", async () => {
    const seen: { auth?: string; host?: string; port?: number } = {};
    const port = await listen(startSocks5Proxy(seen));
    const { socket, leftover } = await connectThroughUpstream({
      host: "public.test",
      port: 8443,
      proxy: { server: `socks5://127.0.0.1:${port}`, username: "user", password: "secret" },
    });
    expect(await exchange(socket, leftover, "hi")).toBe("SOCKS:hi");
    expect(seen).toEqual({ auth: "user:secret", host: "public.test", port: 8443 });
  });

  test("connects directly when the profile has no proxy", async () => {
    const port = await listen(prefixEchoServer("DIRECT:"));
    const { socket, leftover } = await connectThroughUpstream({
      host: "127.0.0.1",
      port,
      proxy: null,
    });
    expect(await exchange(socket, leftover, "x")).toBe("DIRECT:x");
  });
});
