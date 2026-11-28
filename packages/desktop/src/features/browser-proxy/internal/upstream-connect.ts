import net, { type Socket } from "node:net";
import tls from "node:tls";

/**
 * ADR-0065 §2: a host partition sends every request to its local SOCKS5 listener (Chromium
 * applies its implicit loopback bypass to PAC results, so a PAC script cannot send `localhost`
 * to a proxy). The listener then routes per destination: loopback → the host's daemon tunnel,
 * everything else → the active fingerprint profile's proxy, or direct when the profile has none.
 * This module is the "everything else" leg.
 */
export interface UpstreamProxy {
  /** `scheme://host:port` with scheme http, https, socks5 or socks5h (fingerprint-profile.ts). */
  server: string;
  username?: string;
  password?: string;
}

interface ParsedUpstream {
  scheme: "http" | "https" | "socks5";
  host: string;
  port: number;
}

const DEFAULT_CONNECT_TIMEOUT_MS = 15_000;
const DEFAULT_PROXY_PORTS: Record<ParsedUpstream["scheme"], number> = {
  http: 80,
  https: 443,
  socks5: 1080,
};
/** SOCKS5 reply address lengths by ATYP; a domain (0x03) is length-prefixed. */
const SOCKS5_FIXED_ADDRESS_LENGTHS: Record<number, number> = { 0x01: 4, 0x04: 16 };
const MAX_CONNECT_RESPONSE_BYTES = 16 * 1024;

export class UpstreamConnectError extends Error {
  /** SOCKS5 reply code to send back to Chromium. */
  public readonly replyCode: number;

  public constructor(message: string, replyCode: number) {
    super(message);
    this.name = "UpstreamConnectError";
    this.replyCode = replyCode;
  }
}

const REPLY_GENERAL_FAILURE = 0x01;
const REPLY_NOT_ALLOWED = 0x02;
const REPLY_HOST_UNREACHABLE = 0x04;
const REPLY_CONNECTION_REFUSED = 0x05;

export function parseUpstreamProxyServer(server: string): ParsedUpstream {
  const trimmed = server.trim();
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new UpstreamConnectError(`Invalid profile proxy: ${server}`, REPLY_GENERAL_FAILURE);
  }
  const rawScheme = url.protocol.replace(/:$/, "").toLowerCase();
  let scheme: ParsedUpstream["scheme"];
  if (rawScheme === "http" || rawScheme === "https") {
    scheme = rawScheme;
  } else if (rawScheme === "socks5" || rawScheme === "socks5h" || rawScheme === "socks") {
    scheme = "socks5";
  } else {
    throw new UpstreamConnectError(
      `Unsupported profile proxy scheme: ${rawScheme}`,
      REPLY_GENERAL_FAILURE,
    );
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!host) {
    throw new UpstreamConnectError(`Invalid profile proxy: ${server}`, REPLY_GENERAL_FAILURE);
  }
  const defaultPort = DEFAULT_PROXY_PORTS[scheme];
  const port = url.port ? Number(url.port) : defaultPort;
  return { scheme, host, port };
}

function formatAuthority(host: string, port: number): string {
  return host.includes(":") ? `[${host}]:${port}` : `${host}:${port}`;
}

function openTcp(input: {
  host: string;
  port: number;
  useTls: boolean;
  timeoutMs: number;
}): Promise<Socket> {
  return new Promise<Socket>((resolve, reject) => {
    const socket: Socket = input.useTls
      ? tls.connect({ host: input.host, port: input.port, servername: input.host })
      : net.connect({ host: input.host, port: input.port });
    const readyEvent = input.useTls ? "secureConnect" : "connect";
    const timer = setTimeout(() => {
      cleanup();
      socket.destroy();
      reject(new UpstreamConnectError("Timed out connecting", REPLY_HOST_UNREACHABLE));
    }, input.timeoutMs);
    timer.unref?.();
    const onReady = () => {
      cleanup();
      resolve(socket);
    };
    const onError = (error: NodeJS.ErrnoException) => {
      cleanup();
      socket.destroy();
      reject(
        new UpstreamConnectError(
          error.message,
          error.code === "ECONNREFUSED" ? REPLY_CONNECTION_REFUSED : REPLY_HOST_UNREACHABLE,
        ),
      );
    };
    const cleanup = () => {
      clearTimeout(timer);
      socket.off(readyEvent, onReady);
      socket.off("error", onError);
    };
    socket.once(readyEvent, onReady);
    socket.once("error", onError);
  });
}

/** Reads from `socket` until `isComplete` says the reply is whole; returns the buffered bytes. */
function readUntil(
  socket: Socket,
  isComplete: (buffer: Buffer) => number | null,
  timeoutMs: number,
): Promise<{ reply: Buffer; rest: Buffer }> {
  return new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0);
    const timer = setTimeout(() => {
      cleanup();
      reject(new UpstreamConnectError("Profile proxy did not answer", REPLY_GENERAL_FAILURE));
    }, timeoutMs);
    timer.unref?.();
    const onData = (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length > MAX_CONNECT_RESPONSE_BYTES) {
        cleanup();
        reject(new UpstreamConnectError("Profile proxy reply too large", REPLY_GENERAL_FAILURE));
        return;
      }
      const end = isComplete(buffer);
      if (end !== null) {
        cleanup();
        resolve({ reply: buffer.subarray(0, end), rest: buffer.subarray(end) });
      }
    };
    const onEnd = () => {
      cleanup();
      reject(
        new UpstreamConnectError("Profile proxy closed the connection", REPLY_GENERAL_FAILURE),
      );
    };
    const onError = (error: Error) => {
      cleanup();
      reject(new UpstreamConnectError(error.message, REPLY_GENERAL_FAILURE));
    };
    const cleanup = () => {
      clearTimeout(timer);
      socket.off("data", onData);
      socket.off("end", onEnd);
      socket.off("close", onEnd);
      socket.off("error", onError);
    };
    socket.on("data", onData);
    socket.once("end", onEnd);
    socket.once("close", onEnd);
    socket.once("error", onError);
  });
}

async function httpConnect(input: {
  socket: Socket;
  host: string;
  port: number;
  proxy: UpstreamProxy;
  timeoutMs: number;
}): Promise<Buffer> {
  const authority = formatAuthority(input.host, input.port);
  const lines = [`CONNECT ${authority} HTTP/1.1`, `Host: ${authority}`];
  if (typeof input.proxy.username === "string" && typeof input.proxy.password === "string") {
    const token = Buffer.from(`${input.proxy.username}:${input.proxy.password}`).toString("base64");
    lines.push(`Proxy-Authorization: Basic ${token}`);
  }
  input.socket.write(`${lines.join("\r\n")}\r\n\r\n`);
  const { reply, rest } = await readUntil(
    input.socket,
    (buffer) => {
      const end = buffer.indexOf("\r\n\r\n");
      return end === -1 ? null : end + 4;
    },
    input.timeoutMs,
  );
  const statusLine = reply.toString("latin1").split("\r\n", 1)[0] ?? "";
  const status = Number(statusLine.split(" ")[1]);
  if (status !== 200) {
    throw new UpstreamConnectError(
      `Profile proxy refused CONNECT ${authority}: ${statusLine}`,
      status === 403 || status === 407 ? REPLY_NOT_ALLOWED : REPLY_HOST_UNREACHABLE,
    );
  }
  return rest;
}

function ipv6Groups(address: string): number[] {
  const toGroups = (part: string): number[] =>
    part
      ? part.split(":").flatMap((group) => {
          if (!group.includes(".")) return [Number.parseInt(group, 16)];
          const [a = 0, b = 0, c = 0, d = 0] = group.split(".").map(Number);
          return [(a << 8) | b, (c << 8) | d];
        })
      : [];
  const [head = "", tail] = address.split("::");
  const headGroups = toGroups(head);
  if (tail === undefined) return headGroups;
  const tailGroups = toGroups(tail);
  const zeros = Array.from({ length: 8 - headGroups.length - tailGroups.length }, () => 0);
  return [...headGroups, ...zeros, ...tailGroups];
}

function socksAddress(host: string): Buffer {
  if (net.isIPv4(host)) {
    return Buffer.from([0x01, ...host.split(".").map((part) => Number(part))]);
  }
  if (net.isIPv6(host)) {
    const bytes = Buffer.alloc(17);
    bytes[0] = 0x04;
    ipv6Groups(host.split("%")[0] ?? host).forEach((group, index) =>
      bytes.writeUInt16BE(group, 1 + index * 2),
    );
    return bytes;
  }
  const name = Buffer.from(host, "utf8");
  if (name.length > 255) {
    throw new UpstreamConnectError("Destination hostname is too long", REPLY_GENERAL_FAILURE);
  }
  return Buffer.concat([Buffer.from([0x03, name.length]), name]);
}

async function socks5Connect(input: {
  socket: Socket;
  host: string;
  port: number;
  proxy: UpstreamProxy;
  timeoutMs: number;
}): Promise<Buffer> {
  const hasCredentials =
    typeof input.proxy.username === "string" && typeof input.proxy.password === "string";
  input.socket.write(Buffer.from(hasCredentials ? [0x05, 0x02, 0x00, 0x02] : [0x05, 0x01, 0x00]));
  const greeting = await readUntil(
    input.socket,
    (buffer) => (buffer.length >= 2 ? 2 : null),
    input.timeoutMs,
  );
  const method = greeting.reply[1];
  if (greeting.reply[0] !== 0x05 || (method !== 0x00 && method !== 0x02)) {
    throw new UpstreamConnectError("Profile proxy rejected SOCKS5 auth methods", REPLY_NOT_ALLOWED);
  }
  if (method === 0x02) {
    if (!hasCredentials) {
      throw new UpstreamConnectError("Profile proxy needs credentials", REPLY_NOT_ALLOWED);
    }
    const user = Buffer.from(input.proxy.username ?? "", "utf8");
    const pass = Buffer.from(input.proxy.password ?? "", "utf8");
    input.socket.write(
      Buffer.concat([Buffer.from([0x01, user.length]), user, Buffer.from([pass.length]), pass]),
    );
    const auth = await readUntil(
      input.socket,
      (buffer) => (buffer.length >= 2 ? 2 : null),
      input.timeoutMs,
    );
    if (auth.reply[1] !== 0x00) {
      throw new UpstreamConnectError("Profile proxy rejected the credentials", REPLY_NOT_ALLOWED);
    }
  }
  const port = Buffer.alloc(2);
  port.writeUInt16BE(input.port);
  input.socket.write(
    Buffer.concat([Buffer.from([0x05, 0x01, 0x00]), socksAddress(input.host), port]),
  );
  const { reply, rest } = await readUntil(
    input.socket,
    (buffer) => {
      if (buffer.length < 5) return null;
      const atyp = buffer[3];
      const addressLength = SOCKS5_FIXED_ADDRESS_LENGTHS[atyp ?? 0] ?? 1 + buffer[4]!;
      const total = 4 + addressLength + 2;
      return buffer.length >= total ? total : null;
    },
    input.timeoutMs,
  );
  if (reply[1] !== 0x00) {
    throw new UpstreamConnectError(
      `Profile proxy could not reach ${formatAuthority(input.host, input.port)}`,
      reply[1] ?? REPLY_GENERAL_FAILURE,
    );
  }
  return rest;
}

/**
 * Opens a TCP stream to `host:port` through `proxy` (or directly when `proxy` is null).
 * Resolves with the connected socket and any bytes the proxy sent past its reply.
 */
export async function connectThroughUpstream(input: {
  host: string;
  port: number;
  proxy: UpstreamProxy | null;
  timeoutMs?: number;
}): Promise<{ socket: Socket; leftover: Buffer }> {
  const timeoutMs = input.timeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
  if (!input.proxy) {
    const socket = await openTcp({
      host: input.host,
      port: input.port,
      useTls: false,
      timeoutMs,
    });
    return { socket, leftover: Buffer.alloc(0) };
  }
  const upstream = parseUpstreamProxyServer(input.proxy.server);
  const socket = await openTcp({
    host: upstream.host,
    port: upstream.port,
    useTls: upstream.scheme === "https",
    timeoutMs,
  });
  try {
    const leftover =
      upstream.scheme === "socks5"
        ? await socks5Connect({
            socket,
            host: input.host,
            port: input.port,
            proxy: input.proxy,
            timeoutMs,
          })
        : await httpConnect({
            socket,
            host: input.host,
            port: input.port,
            proxy: input.proxy,
            timeoutMs,
          });
    return { socket, leftover };
  } catch (error) {
    socket.destroy();
    throw error;
  }
}
