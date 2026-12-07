//! FigCraft's MCP server for one agent (ADR-0088 §4): the `figcraft-mcp` crate's `Server` over a
//! headless engine session, exactly as `figcraft-cli mcp --headless --automation-read-root R
//! --automation-write-root W` serves it, but in-process: the daemon hands it JSON-RPC lines and
//! gets the replies back. Every request's file access is confined to the roots (rule 18 of
//! FigCraft's AGENTS.md); no live-session network link is installed, so `collab.*` can't reach
//! a server.

use figcraft_engine::Session;
use figcraft_engine::file_access::Roots;
use figcraft_mcp::{Headless, Server};
use napi::bindgen_prelude::*;
use napi_derive::napi;

use crate::actor::Actor;

#[napi]
pub struct McpSession {
    actor: Actor<Server>,
}

#[napi]
impl McpSession {
    /// A server confined to `read_roots` / `write_roots` (both required, as the CLI requires).
    #[napi(constructor)]
    pub fn new(read_roots: Vec<String>, write_roots: Vec<String>) -> Result<Self> {
        if read_roots.is_empty() || write_roots.is_empty() {
            return Err(Error::from_reason("FigCraft's agent server needs a read root and a write root"));
        }
        let roots = Roots::new(&read_roots, &write_roots).map_err(Error::from_reason)?;
        let actor = Actor::spawn("figcraft-mcp", move || {
            // `Headless::new()` would install the live-session network link; this one has none.
            Server::new(Box::new(Headless { session: Session::new() })).with_roots(Some(roots))
        })?;
        Ok(Self { actor })
    }

    /// One JSON-RPC message (a line of the stdio protocol). Resolves with the reply line, or null
    /// for a notification.
    #[napi(ts_return_type = "Promise<string | null>")]
    pub fn handle<'env>(&self, env: &'env Env, line: String) -> Result<Object<'env>> {
        self.actor.run(env, move |server| Ok(server.handle_line(&line)), |_, reply| Ok(reply))
    }

    #[napi]
    pub fn close(&self) {
        self.actor.close();
    }

    #[napi(getter)]
    pub fn closed(&self) -> bool {
        self.actor.is_closed()
    }
}

/// The MCP tool definitions (`tools/list`'s `tools`) as JSON, without starting a session.
#[napi]
pub fn mcp_tool_definitions() -> Result<String> {
    serde_json::to_string(&figcraft_mcp::tool_definitions()).map_err(|e| Error::from_reason(e.to_string()))
}

/// The protocol revision the server implements.
#[napi]
pub fn mcp_protocol_version() -> String {
    figcraft_mcp::PROTOCOL_VERSION.to_string()
}
