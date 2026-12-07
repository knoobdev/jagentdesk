import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { FigcraftFigmaAccount } from "@jagentdesk/protocol/figcraft/rpc-schemas";
import {
  writeJsonFileAtomic,
  type SecretStore,
} from "../../../../packages/server/src/server/plugins/builtin/host-api.js";
import { FigmaError } from "./errors.js";
import { multiplayerTemplate } from "./live/sync-url.js";
import type { FigmaWebApi, FigmaWebCredentials, FigmaWebUser } from "./web-api.js";

// Figma accounts the FigCraft built-in owns (spec 48.2b, ADR-0089). One way in: the desktop
// "Sign in to Figma" window, which hands over the figma.com session cookies and the sync address
// the page opened. Records (no secrets) live in `<root>/figma/accounts.json`; the cookie and the
// sync address only in the built-in secret store under `figcraft/figma/<accountId>/live`, and
// never travel outbound. The first sign-in on a host needs the risk dialog's answer once.
//
// Accounts from v0.12.11–12 (personal access token, OAuth app) are kept as rows that need
// "Sign in to Figma again"; their tokens and OAuth secrets are deleted. One that already had a
// Live sync sign-in keeps it and stays connected.

const LEGACY_SECRETS = ["token", "client_id", "client_secret", "tokens"];

interface AccountRecord {
  id: string;
  method: "figma_web";
  figmaUserId: string;
  handle: string;
  email: string | null;
  authState: "connected" | "sign_in_again";
  teams: { id: string; name: string }[];
  lastError: string | null;
  createdAt_ms: number;
}

interface AccountsFile {
  version: 2;
  /** When the user accepted the risk dialog on this host (ADR-0089 §7). */
  riskAccepted_ms: number | null;
  accounts: AccountRecord[];
}

/** What the sync channel and the web API need; secret. */
export interface FigmaSignInSecret extends FigmaWebCredentials {
  /** The sync address with the file key as `{fileKey}`, query string kept byte for byte. */
  urlTemplate: string;
}

export interface FigmaSignInInput {
  accountId?: string | null;
  acceptRisk?: boolean;
  /** `name=value` pairs of the figma.com cookies. */
  cookies: { name: string; value: string }[];
  multiplayerUrl: string;
  userAgent: string;
}

const secretKey = (accountId: string, name = "live") => `figcraft/figma/${accountId}/${name}`;

export class FigmaAccounts {
  private readonly file: string;
  private state: AccountsFile;
  private legacy: string[] = [];
  private readonly listeners = new Set<() => void>();

  constructor(
    dir: string,
    private readonly secrets: SecretStore,
    private readonly web: FigmaWebApi,
    private readonly now: () => number = Date.now,
  ) {
    this.file = path.join(dir, "accounts.json");
    const read = readAccounts(this.file);
    this.state = read.state;
    this.legacy = read.legacy;
  }

  /**
   * Finishes the upgrade from token/OAuth accounts: their secrets go, the rows stay as
   * `sign_in_again` unless a Live sync sign-in is stored. Runs once, when the plugin starts.
   */
  async migrate(): Promise<void> {
    if (this.legacy.length === 0) return;
    for (const id of this.legacy) {
      for (const name of LEGACY_SECRETS) await this.secrets.delete(secretKey(id, name));
      const signedIn = Boolean(await this.secrets.get(secretKey(id)));
      this.state.accounts = this.state.accounts.map((record) =>
        record.id === id
          ? {
              ...record,
              authState: signedIn ? "connected" : "sign_in_again",
              lastError: signedIn ? null : "Sign in to Figma again.",
            }
          : record,
      );
      if (signedIn && this.state.riskAccepted_ms === null) this.state.riskAccepted_ms = this.now();
    }
    this.legacy = [];
    await this.save();
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  list(): FigcraftFigmaAccount[] {
    return this.state.accounts.map((record) => ({
      id: record.id,
      method: record.method,
      handle: record.handle,
      email: record.email,
      authState: record.authState,
      teams: record.teams,
      lastError: record.lastError,
      createdAt_ms: record.createdAt_ms,
    }));
  }

  get(accountId: string): FigcraftFigmaAccount {
    const account = this.list().find((entry) => entry.id === accountId);
    if (!account) throw new FigmaError("not_found", "No such Figma account.");
    return account;
  }

  private async save(): Promise<void> {
    await writeJsonFileAtomic(this.file, this.state);
    for (const listener of this.listeners) listener();
  }

  private async patch(accountId: string, patch: Partial<AccountRecord>): Promise<void> {
    this.state.accounts = this.state.accounts.map((record) =>
      record.id === accountId ? { ...record, ...patch } : record,
    );
    await this.save();
  }

  /**
   * The desktop window's result. Adds an account, or signs an existing one in again (the
   * `accountId` given, or the account of the same Figma user).
   */
  async signIn(input: FigmaSignInInput): Promise<FigcraftFigmaAccount> {
    if (this.state.riskAccepted_ms === null && input.acceptRisk !== true)
      throw new FigmaError(
        "risk_not_accepted",
        "Accept the risk of Figma's private sync protocol first.",
      );
    const secret = signInSecret(input);
    // Who signed in: the web app's session state; the sync address's user id when it says nothing.
    const me = await this.web.me(secret).catch(() => null);
    const figmaUserId = me?.id ?? userIdOf(input.multiplayerUrl);
    const existing = this.state.accounts.find((record) =>
      input.accountId
        ? record.id === input.accountId
        : figmaUserId && record.figmaUserId === figmaUserId,
    );
    if (input.accountId && !existing) throw new FigmaError("not_found", "No such Figma account.");
    const id = existing?.id ?? `fga_${randomBytes(9).toString("base64url")}`;
    await this.secrets.set(secretKey(id), JSON.stringify(secret));
    if (this.state.riskAccepted_ms === null) this.state.riskAccepted_ms = this.now();
    const record = accountRecord({ id, existing, me, figmaUserId, now: this.now() });
    this.state.accounts = existing
      ? this.state.accounts.map((entry) => (entry.id === id ? record : entry))
      : [...this.state.accounts, record];
    await this.save();
    return this.get(id);
  }

  /** The stored sign-in; `sign_in_again` when there is none. */
  async credentials(accountId: string): Promise<FigmaSignInSecret> {
    this.get(accountId);
    const raw = await this.secrets.get(secretKey(accountId));
    if (raw) {
      try {
        return JSON.parse(raw) as FigmaSignInSecret;
      } catch {
        // A damaged record is a missing one.
      }
    }
    throw new FigmaError("sign_in_again", "Sign in to Figma again.");
  }

  /** Figma refused the stored sign-in: forget it; the row asks to sign in again. */
  async refused(accountId: string, reason: string): Promise<void> {
    await this.secrets.delete(secretKey(accountId));
    await this.patch(accountId, { authState: "sign_in_again", lastError: reason });
  }

  async remove(accountId: string): Promise<void> {
    this.get(accountId);
    await this.secrets.delete(secretKey(accountId));
    this.state.accounts = this.state.accounts.filter((record) => record.id !== accountId);
    await this.save();
  }

  async addTeam(accountId: string, team: { id: string; name: string }): Promise<void> {
    const record = this.state.accounts.find((entry) => entry.id === accountId);
    if (!record) throw new FigmaError("not_found", "No such Figma account.");
    await this.patch(accountId, {
      teams: [...record.teams.filter((entry) => entry.id !== team.id), team],
    });
  }
}

function userIdOf(multiplayerUrl: string): string {
  return /[?&]user-id=(\d+)/.exec(multiplayerUrl)?.[1] ?? "";
}

/** A signed-in account row: the web app's answer first, what the row already had next. */
function accountRecord(input: {
  id: string;
  existing: AccountRecord | undefined;
  me: FigmaWebUser | null;
  figmaUserId: string;
  now: number;
}): AccountRecord {
  const { id, existing, me, figmaUserId } = input;
  return {
    id,
    method: "figma_web",
    figmaUserId: figmaUserId || existing?.figmaUserId || "",
    handle: me?.handle ?? existing?.handle ?? `Figma user ${figmaUserId || id.slice(4, 10)}`,
    email: me?.email ?? existing?.email ?? null,
    authState: "connected",
    teams: existing?.teams ?? [],
    lastError: null,
    createdAt_ms: existing?.createdAt_ms ?? input.now,
  };
}

/** The cookie header and sync address template a sign-in stores (never sent outbound). */
function signInSecret(input: FigmaSignInInput): FigmaSignInSecret {
  const cookie = input.cookies
    .filter((entry) => entry.name && !/[;\r\n]/.test(entry.name + entry.value))
    .map((entry) => `${entry.name}=${entry.value}`)
    .join("; ");
  if (!cookie) throw new FigmaError("invalid_input", "The sign-in returned no Figma session.");
  return {
    cookie,
    userAgent: input.userAgent || "Mozilla/5.0",
    urlTemplate: multiplayerTemplate(input.multiplayerUrl),
  };
}

/** Reads `accounts.json`; v1 rows (token/OAuth) come back as `figma_web` rows to migrate. */
function readAccounts(file: string): { state: AccountsFile; legacy: string[] } {
  const empty: AccountsFile = { version: 2, riskAccepted_ms: null, accounts: [] };
  let parsed: {
    version?: number;
    riskAccepted_ms?: number | null;
    accounts?: (Omit<AccountRecord, "method" | "authState"> & {
      method?: string;
      authState?: string;
    })[];
  };
  try {
    parsed = JSON.parse(readFileSync(file, "utf8")) as typeof parsed;
  } catch {
    return { state: empty, legacy: [] };
  }
  const legacy: string[] = [];
  const accounts: AccountRecord[] = (parsed.accounts ?? []).map((record) => {
    if (record.method !== "figma_web") legacy.push(record.id);
    return {
      id: record.id,
      method: "figma_web",
      figmaUserId: record.figmaUserId ?? "",
      handle: record.handle ?? "Figma",
      email: record.email ?? null,
      authState:
        record.authState === "connected" && record.method === "figma_web"
          ? "connected"
          : "sign_in_again",
      teams: record.teams ?? [],
      lastError: record.lastError ?? null,
      createdAt_ms: record.createdAt_ms ?? 0,
    };
  });
  return {
    state: { version: 2, riskAccepted_ms: parsed.riskAccepted_ms ?? null, accounts },
    legacy,
  };
}
