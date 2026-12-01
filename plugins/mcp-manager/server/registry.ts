import type { FieldSpec, LaunchSpec } from "./store.js";

// Install sources (spec 46.1 step 2, ADR-0078 §4).
//
// Official MCP Registry, read-only, no auth (registry-hosted openapi.yaml, checked 2026-12-01):
//   GET /v0.1/servers?search=<≥3 chars>&limit=<1..100>&version=latest
//       → { servers: [{ server: ServerJSON, _meta: { "io.modelcontextprotocol.registry/official":
//           { status: active|deprecated|deleted, isLatest, publishedAt, … } } }],
//           metadata: { nextCursor?, count } }
//   GET /v0.1/servers/{url-encoded name}/versions/latest → one { server, _meta }
// ServerJSON: name (`com.vendor/x` reverse-DNS or `io.github.user/x`), title, description,
// version, websiteUrl, repository {url, source}, packages[] {registryType npm|pypi|oci|…,
// identifier, version, runtimeHint, transport {type stdio}, runtimeArguments, packageArguments,
// environmentVariables [{name, description, isRequired, isSecret, default, value}]},
// remotes[] {type streamable-http|sse, url, headers [{name, description, isRequired, isSecret,
// value}]}. The registry verifies the namespace at publish time (GitHub sign-in for io.github.*,
// DNS/HTTP proof for reverse-DNS names).
//
// Pins: npm `GET <npm>/<name>/latest` → version; PyPI `GET <pypi>/pypi/<name>/json` →
// info.version. A GitHub link reads `package.json` from raw.githubusercontent.com.

export const OFFICIAL_REGISTRY_URL = "https://registry.modelcontextprotocol.io";

export interface RegistryEndpoints {
  registry: string;
  npm: string;
  pypi: string;
  githubRaw: string;
}

export const DEFAULT_ENDPOINTS: RegistryEndpoints = {
  registry: OFFICIAL_REGISTRY_URL,
  npm: "https://registry.npmjs.org",
  pypi: "https://pypi.org",
  githubRaw: "https://raw.githubusercontent.com",
};

/** Everything an install needs, before the user approves it. */
export interface InstallPlan {
  name: string;
  publisher: string | null;
  sourceUrl: string | null;
  sourceKind: "registry" | "link" | "command" | "url";
  official: boolean;
  verified: boolean;
  registryName: string | null;
  description: string | null;
  version: string | null;
  launch: LaunchSpec;
  fields: FieldSpec[];
}

export class InstallSourceError extends Error {
  constructor(
    message: string,
    readonly code: "unsupported_link" | "registry_error" | "invalid_input" | "not_found",
  ) {
    super(message);
  }
}

type Fetch = typeof fetch;

interface KeyValueInput {
  name?: string;
  description?: string;
  isRequired?: boolean;
  isSecret?: boolean;
  default?: string;
  value?: string;
}
interface ArgumentInput extends KeyValueInput {
  type?: string;
  valueHint?: string;
}
interface PackageJson {
  registryType?: string;
  identifier?: string;
  version?: string;
  runtimeHint?: string;
  transport?: { type?: string; url?: string };
  runtimeArguments?: ArgumentInput[];
  packageArguments?: ArgumentInput[];
  environmentVariables?: KeyValueInput[];
}
interface RemoteJson {
  type?: string;
  url?: string;
  headers?: KeyValueInput[];
}
export interface ServerJson {
  name: string;
  title?: string;
  description?: string;
  version?: string;
  websiteUrl?: string;
  repository?: { url?: string; source?: string };
  packages?: PackageJson[];
  remotes?: RemoteJson[];
}
interface ServerResponse {
  server: ServerJson;
  _meta?: Record<string, { status?: string; isLatest?: boolean } | undefined>;
}

const OFFICIAL_META = "io.modelcontextprotocol.registry/official";
const REGISTRY_NAME = /^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/u;
const FETCH_TIMEOUT_MS = 15_000;

export class InstallSources {
  constructor(
    private readonly endpoints: RegistryEndpoints = DEFAULT_ENDPOINTS,
    private readonly fetchFn: Fetch = fetch,
  ) {}

  private async getJson<T>(url: string): Promise<T | null> {
    let response: Response;
    try {
      response = await this.fetchFn(url, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    } catch (error) {
      throw new InstallSourceError(
        `Could not reach ${new URL(url).host}: ${error instanceof Error ? error.message : String(error)}`,
        "registry_error",
      );
    }
    if (response.status === 404) return null;
    if (!response.ok)
      throw new InstallSourceError(
        `${new URL(url).host} answered ${response.status}`,
        "registry_error",
      );
    return (await response.json()) as T;
  }

  /** Official registry search; active, latest entries only. */
  async search(query: string, limit = 10): Promise<InstallPlan[]> {
    const trimmed = query.trim();
    if (trimmed.length < 3)
      throw new InstallSourceError("Search needs at least 3 characters", "invalid_input");
    const url = new URL("/v0.1/servers", this.endpoints.registry);
    url.searchParams.set("search", trimmed);
    url.searchParams.set("limit", String(Math.min(Math.max(limit, 1), 100)));
    url.searchParams.set("version", "latest");
    const body = await this.getJson<{ servers?: ServerResponse[] }>(url.toString());
    const plans: InstallPlan[] = [];
    for (const entry of body?.servers ?? []) {
      if (!isActive(entry)) continue;
      const plan = await this.planFromServer(entry.server).catch(() => null);
      if (plan) plans.push(plan);
      if (plans.length >= limit) break;
    }
    return plans;
  }

  async byRegistryName(name: string): Promise<InstallPlan | null> {
    const url = new URL(
      `/v0.1/servers/${encodeURIComponent(name)}/versions/latest`,
      this.endpoints.registry,
    );
    const entry = await this.getJson<ServerResponse>(url.toString());
    if (!entry || !isActive(entry)) return null;
    return this.planFromServer(entry.server);
  }

  /**
   * A registry name or page, a GitHub repository, a server URL, or a command line. Anything not
   * found in the official registry is `official: false`.
   */
  async resolve(input: string): Promise<InstallPlan> {
    const text = input.trim();
    if (!text) throw new InstallSourceError("Paste a link, a command or a URL", "invalid_input");
    if (REGISTRY_NAME.test(text) && !text.includes("://")) {
      const plan = await this.byRegistryName(text);
      if (plan) return plan;
      throw new InstallSourceError(`${text} is not in the MCP Registry`, "not_found");
    }
    if (/^(npx|uvx|docker|node|python3?|bunx|pnpm|deno)\b/u.test(text))
      return this.fromCommand(text);
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      throw new InstallSourceError(
        "Paste a registry link, a GitHub repository, a server URL or a command",
        "invalid_input",
      );
    }
    const registryHost = new URL(this.endpoints.registry).host;
    if (url.host === registryHost || url.host === "registry.modelcontextprotocol.io") {
      const name = registryNameFromUrl(url);
      if (name) {
        const plan = await this.byRegistryName(name);
        if (plan) return plan;
      }
      throw new InstallSourceError("That registry link does not name a server", "unsupported_link");
    }
    if (url.host === "github.com") return this.fromGitHub(url);
    return this.fromServerUrl(url);
  }

  private async planFromServer(server: ServerJson): Promise<InstallPlan> {
    const name = server.title?.trim() || displayNameFromRegistryName(server.name);
    const publisher = publisherFromRegistryName(server.name);
    const sourceUrl =
      server.repository?.url ??
      server.websiteUrl ??
      `${this.endpoints.registry}/v0.1/servers/${encodeURIComponent(server.name)}/versions/latest`;
    const base = {
      name,
      publisher,
      sourceUrl,
      sourceKind: "registry" as const,
      official: true,
      verified: namespaceMatches(server),
      registryName: server.name,
      description: server.description ?? null,
    };
    const remote = pickRemote(server.remotes ?? []);
    if (remote?.url) {
      return {
        ...base,
        version: server.version ?? null,
        launch: {
          transport: "remote",
          url: remote.url,
          remoteTransport: remote.type === "sse" ? "sse" : "streamable-http",
          headers: constantValues(remote.headers ?? []),
        },
        fields: fieldsFrom(remote.headers ?? [], "header"),
      };
    }
    const pkg = pickPackage(server.packages ?? []);
    if (!pkg) throw new InstallSourceError(`${name} has no runnable package`, "unsupported_link");
    const version = pkg.version ?? (await this.latestVersion(pkg));
    return {
      ...base,
      version,
      launch: commandForPackage(pkg, version),
      fields: fieldsFrom(pkg.environmentVariables ?? [], "env"),
    };
  }

  private async latestVersion(pkg: PackageJson): Promise<string> {
    const identifier = pkg.identifier ?? "";
    if (pkg.registryType === "npm") return this.npmVersion(identifier);
    if (pkg.registryType === "pypi") return this.pypiVersion(identifier);
    throw new InstallSourceError(`No pinned version for ${identifier}`, "unsupported_link");
  }

  async npmVersion(name: string): Promise<string> {
    const body = await this.getJson<{ version?: string }>(
      `${this.endpoints.npm}/${name.replace("/", "%2F")}/latest`,
    );
    if (!body?.version) throw new InstallSourceError(`npm has no package ${name}`, "not_found");
    return body.version;
  }

  async pypiVersion(name: string): Promise<string> {
    const body = await this.getJson<{ info?: { version?: string } }>(
      `${this.endpoints.pypi}/pypi/${encodeURIComponent(name)}/json`,
    );
    if (!body?.info?.version)
      throw new InstallSourceError(`PyPI has no package ${name}`, "not_found");
    return body.info.version;
  }

  private async fromCommand(text: string): Promise<InstallPlan> {
    const words = splitCommand(text);
    const [command, ...rest] = words;
    if (!command) throw new InstallSourceError("Empty command", "invalid_input");
    let args = rest;
    let version: string | null = null;
    let label = command;
    if (command === "npx" || command === "bunx") {
      const index = args.findIndex((arg) => !arg.startsWith("-"));
      if (index < 0) throw new InstallSourceError("npx needs a package", "invalid_input");
      const { name, version: given } = splitNpmSpec(args[index]!);
      version = given && given !== "latest" ? given : await this.npmVersion(name);
      args = [...args.slice(0, index), `${name}@${version}`, ...args.slice(index + 1)];
      if (command === "npx" && !args.includes("-y") && !args.includes("--yes"))
        args = ["-y", ...args];
      label = name;
    } else if (command === "uvx") {
      const index = args.findIndex((arg) => !arg.startsWith("-"));
      if (index < 0) throw new InstallSourceError("uvx needs a package", "invalid_input");
      const [name, given] = args[index]!.split("==");
      version = given || (await this.pypiVersion(name!));
      args = [...args.slice(0, index), `${name}==${version}`, ...args.slice(index + 1)];
      label = name!;
    } else if (command === "docker") {
      const image = args.findLast((arg) => !arg.startsWith("-"));
      if (!image) throw new InstallSourceError("docker run needs an image", "invalid_input");
      const tag = image.includes("@") ? image.split("@")[1]! : image.split(":")[1];
      if (!tag || tag === "latest")
        throw new InstallSourceError(
          "Pin the image to a tag or digest (not latest)",
          "invalid_input",
        );
      version = tag;
      label = image.split(/[:@]/u)[0]!.split("/").at(-1)!;
    } else {
      // node/python/deno …: the script names the server.
      const script = args.find((arg) => !arg.startsWith("-"));
      if (script)
        label = script
          .split(/[\\/]/u)
          .at(-1)!
          .replace(/\.[a-z]+$/iu, "");
    }
    const env: Record<string, string> = {};
    return {
      name: displayNameFromPackage(label),
      publisher: null,
      sourceUrl: null,
      sourceKind: "command",
      official: false,
      verified: false,
      registryName: null,
      description: null,
      version,
      launch: { transport: "stdio", command, args, env },
      fields: [],
    };
  }

  private async fromGitHub(url: URL): Promise<InstallPlan> {
    const [owner, repo] = url.pathname.split("/").filter(Boolean);
    if (!owner || !repo)
      throw new InstallSourceError(
        "That GitHub link does not name a repository",
        "unsupported_link",
      );
    const repoName = repo.replace(/\.git$/u, "");
    // The registry first: a server published from this repository is the official source.
    if (repoName.length >= 3) {
      const matches = await this.search(repoName, 20).catch(() => []);
      const match = matches.find((plan) =>
        plan.sourceUrl
          ?.toLowerCase()
          .startsWith(`https://github.com/${owner}/${repoName}`.toLowerCase()),
      );
      if (match) return match;
    }
    const pkg = await this.getJson<{ name?: string; private?: boolean }>(
      `${this.endpoints.githubRaw}/${owner}/${repoName}/HEAD/package.json`,
    ).catch(() => null);
    if (pkg?.name && !pkg.private) {
      const version = await this.npmVersion(pkg.name);
      return {
        name: displayNameFromPackage(pkg.name),
        publisher: `${owner} (GitHub)`,
        sourceUrl: `https://github.com/${owner}/${repoName}`,
        sourceKind: "link",
        official: false,
        verified: false,
        registryName: null,
        description: null,
        version,
        launch: {
          transport: "stdio",
          command: "npx",
          args: ["-y", `${pkg.name}@${version}`],
          env: {},
        },
        fields: [],
      };
    }
    throw new InstallSourceError(
      "I couldn't read an install source from that repository; send the package name, the command or the server URL",
      "unsupported_link",
    );
  }

  private async fromServerUrl(url: URL): Promise<InstallPlan> {
    if (!isAllowedRemoteUrl(url.toString()))
      throw new InstallSourceError("Remote servers must use HTTPS", "invalid_input");
    // A vendor's own URL is official when the registry lists a server at the same origin.
    const label = vendorLabel(url.hostname);
    if (label && label.length >= 3) {
      const matches = await this.search(label, 20).catch(() => []);
      const match = matches.find(
        (plan) => plan.launch.transport === "remote" && sameOrigin(plan.launch.url, url),
      );
      if (match) return { ...match, sourceKind: "url" };
    }
    return {
      name: displayNameFromUrl(url),
      publisher: url.hostname,
      sourceUrl: url.toString(),
      sourceKind: "url",
      official: false,
      verified: false,
      registryName: null,
      description: null,
      version: null,
      launch: { transport: "remote", url: url.toString(), remoteTransport: "auto", headers: {} },
      fields: [],
    };
  }
}

function isActive(entry: ServerResponse): boolean {
  const status = entry._meta?.[OFFICIAL_META]?.status;
  return status === undefined || status === "active";
}

/** Spec 46.5: remote servers only over HTTPS, except on this machine. */
export function isAllowedRemoteUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol === "https:") return true;
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  return url.protocol === "http:" && local;
}

function pickRemote(remotes: RemoteJson[]): RemoteJson | undefined {
  const usable = remotes.filter((remote) => remote.url && isAllowedRemoteUrl(remote.url));
  return (
    usable.find((remote) => remote.type === "streamable-http") ??
    usable.find((remote) => remote.type === "sse")
  );
}

function pickPackage(packages: PackageJson[]): PackageJson | undefined {
  const stdio = packages.filter(
    (pkg) => (pkg.transport?.type ?? "stdio") === "stdio" && pkg.identifier,
  );
  for (const type of ["npm", "pypi", "oci"])
    for (const pkg of stdio) if (pkg.registryType === type) return pkg;
  return undefined;
}

function argumentWords(args: ArgumentInput[] | undefined): string[] {
  const words: string[] = [];
  for (const arg of args ?? []) {
    const value = arg.value ?? arg.default;
    // Arguments with user-provided placeholders are left out; they stay the user's to add.
    if (value !== undefined && value.includes("{")) continue;
    if (arg.type === "named" && arg.name) {
      words.push(arg.name);
      if (value !== undefined) words.push(value);
    } else if (value !== undefined) words.push(value);
  }
  return words;
}

export function commandForPackage(pkg: PackageJson, version: string): LaunchSpec {
  const identifier = pkg.identifier ?? "";
  const runtimeArgs = argumentWords(pkg.runtimeArguments);
  const packageArgs = argumentWords(pkg.packageArguments);
  const env = constantValues(pkg.environmentVariables ?? []);
  if (pkg.registryType === "npm")
    return {
      transport: "stdio",
      command: "npx",
      args: ["-y", ...runtimeArgs, `${identifier}@${version}`, ...packageArgs],
      env,
    };
  if (pkg.registryType === "pypi")
    return {
      transport: "stdio",
      command: "uvx",
      args: [...runtimeArgs, `${identifier}==${version}`, ...packageArgs],
      env,
    };
  // OCI: secrets go to the container by name (`-e NAME`), never on the command line.
  const image =
    identifier.includes(":") || identifier.includes("@") ? identifier : `${identifier}:${version}`;
  const envNames = (pkg.environmentVariables ?? []).flatMap((entry) =>
    entry.name ? ["-e", entry.name] : [],
  );
  return {
    transport: "stdio",
    command: "docker",
    args: ["run", "-i", "--rm", ...envNames, ...runtimeArgs, image, ...packageArgs],
    env,
  };
}

function constantValues(inputs: KeyValueInput[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const input of inputs) {
    if (!input.name || input.isSecret) continue;
    const value = input.value ?? input.default;
    if (value !== undefined && !value.includes("{")) out[input.name] = value;
  }
  return out;
}

function fieldsFrom(inputs: KeyValueInput[], kind: "env" | "header"): FieldSpec[] {
  const fields: FieldSpec[] = [];
  for (const input of inputs) {
    if (!input.name) continue;
    const constant = input.value ?? input.default;
    const templated = constant?.includes("{") ?? false;
    if (constant !== undefined && !templated && !input.isSecret) continue;
    if (!input.isRequired && !input.isSecret && !templated) continue;
    fields.push({
      name: input.name,
      label: input.name,
      description: input.description ?? null,
      kind,
      required: input.isRequired ?? false,
      secret: input.isSecret ?? true,
      format: templated ? constant!.replace(/\{[^}]+\}/gu, "{value}") : null,
    });
  }
  return fields;
}

/** `com.mobbin/mcp` → `mobbin.com`; `io.github.octo/x` → `octo (GitHub)`. */
export function publisherFromRegistryName(name: string): string {
  const namespace = name.split("/")[0] ?? name;
  const github = /^io\.github\.([^/]+)$/u.exec(namespace);
  if (github) return `${github[1]} (GitHub)`;
  return namespace.split(".").toReversed().join(".");
}

function namespaceMatches(server: ServerJson): boolean {
  const namespace = server.name.split("/")[0] ?? "";
  const github = /^io\.github\.([^/]+)$/iu.exec(namespace);
  if (github)
    return (
      server.repository?.url
        ?.toLowerCase()
        .startsWith(`https://github.com/${github[1]!.toLowerCase()}/`) ?? false
    );
  const domain = namespace.split(".").toReversed().join(".").toLowerCase();
  const hosts = [server.websiteUrl, ...(server.remotes ?? []).map((remote) => remote.url)].flatMap(
    (value) => {
      try {
        return value ? [new URL(value).hostname.toLowerCase()] : [];
      } catch {
        return [];
      }
    },
  );
  return hosts.some((host) => host === domain || host.endsWith(`.${domain}`));
}

function displayNameFromRegistryName(name: string): string {
  const leaf = name.split("/")[1] ?? name;
  const vendor = publisherFromRegistryName(name).split(/[ .]/u)[0] ?? leaf;
  const base = /^(mcp|server|mcp-server)$/iu.test(leaf) ? vendor : leaf;
  return titleCase(base.replace(/[-_]?mcp(-server)?$/iu, "") || base);
}

function displayNameFromPackage(name: string): string {
  const leaf = name.split("/").at(-1) ?? name;
  const scope = name.startsWith("@") ? name.slice(1).split("/")[0] : null;
  const trimmed = leaf.replace(/^(mcp-server-|server-)/iu, "").replace(/[-_]?mcp(-server)?$/iu, "");
  return titleCase(trimmed || scope || leaf);
}

/** `https://mcp.mobbin.com/mcp` → "Mobbin"; a local or IP address → "MCP at 127.0.0.1:8080". */
function displayNameFromUrl(url: URL): string {
  const host = url.hostname;
  if (host === "localhost" || /^[\d.]+$/u.test(host) || host.startsWith("["))
    return `MCP at ${url.host}`;
  return titleCase(vendorLabel(host) ?? host);
}

function vendorLabel(host: string): string | null {
  const parts = host.split(".").filter((part) => !/^(mcp|api|www|app)$/u.test(part));
  if (parts.length === 0) return null;
  return parts.length >= 2 ? parts[parts.length - 2]! : parts[0]!;
}

function titleCase(value: string): string {
  return value
    .split(/[-_ ]+/u)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join(" ");
}

function sameOrigin(a: string, b: URL): boolean {
  try {
    return new URL(a).origin === b.origin;
  } catch {
    return false;
  }
}

function registryNameFromUrl(url: URL): string | null {
  const decoded = decodeURIComponent(url.pathname);
  const match = /servers\/([a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+)/u.exec(decoded);
  return match?.[1] ?? url.searchParams.get("name");
}

function splitNpmSpec(spec: string): { name: string; version: string | null } {
  const at = spec.lastIndexOf("@");
  if (at > 0) return { name: spec.slice(0, at), version: spec.slice(at + 1) };
  return { name: spec, version: null };
}

/** Shell-like split: quotes group words; no expansion. */
export function splitCommand(text: string): string[] {
  const words: string[] = [];
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/gu;
  for (const match of text.matchAll(pattern)) words.push(match[1] ?? match[2] ?? match[3] ?? "");
  return words;
}

/** The exact command line the card shows (`npx -y pkg@1.2.3`). */
export function commandLine(launch: LaunchSpec): string | null {
  if (launch.transport !== "stdio") return null;
  return [launch.command, ...launch.args]
    .map((word) =>
      /^[A-Za-z0-9_@%+=:,./-]+$/u.test(word) ? word : `'${word.replace(/'/gu, "'\\''")}'`,
    )
    .join(" ");
}
