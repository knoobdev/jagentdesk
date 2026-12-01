import type { BuiltinServerHost } from "../../../packages/server/src/server/plugins/builtin/host-api.js";

// MCP Manager built-in (spec 46, ADR-0078). Registrations land with the daemon service.
export function register(_host: BuiltinServerHost) {}
