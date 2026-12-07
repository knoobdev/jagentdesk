//! JAgentDesk (ADR-0088): presence from outside FigCraft's own sessions, shown with the live
//! session's own avatars data, cursors, selection outlines, follow frame and follow.
//!
//! A host that watches another app's copy of the open file (JAgentDesk's Figma sync channel)
//! hands FigCraft who is there with `collab.bridge`; FigCraft draws them as it draws the people of
//! a live session. A bridged session has no link and no sync client: nothing is sent, the document
//! never syncs, ending it tells no link, and following never changes the page (the host opens the
//! page a person is on). Layers are named by path from the page (`[name, nth]` per step: the
//! `nth` child of that name), because the host only knows the other app's ids.

use figcraft_geom::Point;

use super::types::{MAX_PEERS, SessionId, Status};
use super::{Live, NodeId, Peer, Presence, Result, Session, Value, bad, get, json, sanitize};

const CMD: &str = "collab.bridge";
/// At most this many pins (comment threads) are drawn.
pub const MAX_PINS: usize = 500;

/// A pin the host asked to show on the canvas (a comment thread), in page coordinates.
#[derive(Clone, Debug, PartialEq)]
pub struct Pin {
    pub id: String,
    /// The text in the pin (a thread's number or the author's initials).
    pub label: String,
    pub color: String,
    pub at: (f64, f64),
    pub resolved: bool,
    /// The thread the host shows: drawn larger.
    pub active: bool,
}

/// What a bridged session keeps beside [`Live`]'s peers and presence.
#[derive(Clone, Debug, Default)]
pub struct Bridged {
    pub pins: Vec<Pin>,
    /// The pin clicked on the canvas since the host last asked (`collab.bridge` answers it once).
    pub clicked: Option<String>,
}

/// One `[name, nth]` step of a layer path.
fn step(v: &Value) -> Option<(String, usize)> {
    let a = v.as_array()?;
    let name = a.first()?.as_str()?.to_string();
    let nth = a.get(1).and_then(Value::as_u64).and_then(|n| usize::try_from(n).ok()).unwrap_or(0);
    Some((name, nth))
}

/// The layer at `path` under `page` (`None` when the copy has no such layer).
pub fn resolve(doc: &figcraft_doc::Document, page: NodeId, path: &Value) -> Option<NodeId> {
    let mut at = page;
    for v in path.as_array()?.iter().take(256) {
        let (name, nth) = step(v)?;
        let n = doc.node(at)?;
        at = *n.children.iter().filter(|c| doc.node(**c).is_some_and(|c| c.name == name)).nth(nth)?;
    }
    (at != page).then_some(at)
}

fn pair(v: Option<&Value>) -> Option<(f64, f64)> {
    let a = v?.as_array()?;
    Some((a.first()?.as_f64()?, a.get(1)?.as_f64()?))
}

fn rect(v: Option<&Value>) -> Option<(f64, f64, f64, f64)> {
    let a = v?.as_array()?;
    Some((a.first()?.as_f64()?, a.get(1)?.as_f64()?, a.get(2)?.as_f64()?, a.get(3)?.as_f64()?))
}

fn text(v: &Value, key: &str, max: usize) -> String {
    get(v, key).and_then(Value::as_str).unwrap_or("").chars().filter(|c| !c.is_control()).take(max).collect()
}

/// `collab.bridge`: see the command's help.
fn bridge(s: &mut Session, p: &Value) -> Result<Value> {
    let Ok(ds) = s.ds() else { return Err(bad(CMD, "no file is open")) };
    let (uid, page, doc) = (ds.uid, ds.page, ds.doc.clone());
    if get(p, "off").and_then(Value::as_bool) == Some(true) {
        let ended = s.bridge_end(uid);
        return Ok(json!({"ended": ended}));
    }
    let given = get(p, "peers").is_some();
    let mut peers = Vec::new();
    let mut presence = Vec::new();
    for v in get(p, "peers").and_then(Value::as_array).into_iter().flatten().take(MAX_PEERS) {
        let Some(client) = get(v, "client").and_then(Value::as_u64).and_then(|n| u32::try_from(n).ok()) else {
            return Err(bad(CMD, "each of `peers` needs a numeric `client`"));
        };
        peers.push(Peer { client_id: client, name: text(v, "name", super::MAX_NAME), color: text(v, "color", 16) });
        let selection: Vec<NodeId> = get(v, "selection")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .take(super::MAX_SELECTION)
            .filter_map(|path| resolve(&doc, page, path))
            .collect();
        let here = Presence {
            cursor: pair(get(v, "cursor")).map(|(x, y)| (page, x, y)),
            selection: (!selection.is_empty()).then_some(selection),
            viewport: rect(get(v, "viewport")).map(|(x, y, w, h)| (page, x, y, w, h)),
            editing_text: None,
        };
        presence.push((client, sanitize(here)));
    }
    let pins_given = get(p, "pins").is_some();
    let mut pins = Vec::new();
    for v in get(p, "pins").and_then(Value::as_array).into_iter().flatten().take(MAX_PINS) {
        let offset = pair(get(v, "offset")).unwrap_or((0.0, 0.0));
        let at = match get(v, "path") {
            Some(path) => resolve(&doc, page, path).map(|n| doc.world_transform(n) * Point::new(offset.0, offset.1)).map(|q| (q.x, q.y)),
            None => pair(get(v, "at")),
        };
        let Some(at) = at.filter(|a| a.0.is_finite() && a.1.is_finite()) else { continue };
        pins.push(Pin {
            id: text(v, "id", 128),
            label: text(v, "label", 4),
            color: text(v, "color", 16),
            at,
            resolved: get(v, "resolved").and_then(Value::as_bool) == Some(true),
            active: get(v, "active").and_then(Value::as_bool) == Some(true),
        });
    }
    let focus = get(p, "focus").and_then(Value::as_str).map(str::to_string);
    let id = s.bridge_session(uid);
    let Some(live) = s.live.sessions.get_mut(&id) else { return Err(bad(CMD, "the bridged session went away")) };
    // Only what is given changes: `{}` asks what happened (follow, a clicked pin) and touches nothing.
    if given {
        live.peers = peers.into_iter().map(|p| (p.client_id, p)).collect();
        live.presence = presence.into_iter().collect();
        if live.follow.is_some_and(|f| !live.peers.contains_key(&f)) {
            live.unfollow();
        }
    }
    let bridged = live.bridged.get_or_insert_with(Bridged::default);
    if pins_given {
        bridged.pins = pins;
    }
    let clicked = bridged.clicked.take();
    let target = focus.as_deref().and_then(|f| bridged.pins.iter().find(|p| p.id == f)).map(|p| p.at);
    let shown: Vec<&str> = bridged.pins.iter().map(|p| p.id.as_str()).collect();
    let mut answer = json!({"session": id, "follow": live.follow, "clicked": clicked, "pins": shown});
    // A followed person who moved: show where they are now.
    if given && live.follow.is_some() {
        s.live_follow_apply(id);
    }
    // Go to a pin (the zoom stays); following someone stops, as when you move yourself.
    if let Some((x, y)) = target {
        s.live_unfollow();
        if let Ok(ds) = s.ds_mut() {
            ds.view.cx = x;
            ds.view.cy = y;
            ds.revision += 1;
        }
        answer["follow"] = Value::Null;
    }
    if let Ok(ds) = s.ds() {
        let selected = ds.selection.first().and_then(|n| path_of(&ds.doc, ds.page, *n));
        answer["view"] = json!({"center": [ds.view.cx, ds.view.cy], "zoom": ds.view.zoom});
        answer["selection"] = selected.map_or(Value::Null, |(path, origin)| json!({"path": path, "origin": [origin.0, origin.1]}));
    }
    Ok(answer)
}

/// Layer `id`'s path from `page` (the inverse of [`resolve`]) and its top-left corner in page
/// coordinates; `None` for a layer on another page.
fn path_of(doc: &figcraft_doc::Document, page: NodeId, id: NodeId) -> Option<(Vec<Value>, (f64, f64))> {
    let mut steps = Vec::new();
    let mut at = id;
    for _ in 0..256 {
        if at == page {
            steps.reverse();
            let o = doc.world_transform(id) * Point::new(0.0, 0.0);
            return Some((steps, (o.x, o.y)));
        }
        let n = doc.node(at)?;
        let parent = doc.node(n.parent?)?;
        let nth = parent.children.iter().take_while(|c| **c != at).filter(|c| doc.node(**c).is_some_and(|c| c.name == n.name)).count();
        steps.push(json!([n.name, nth]));
        at = parent.id;
    }
    None
}

impl Session {
    /// The bridged session of document `uid`, started when it has none (a session of FigCraft's
    /// own on that document is left alone: the host's presence then isn't shown).
    fn bridge_session(&mut self, uid: u64) -> SessionId {
        if let Some(l) = self.live.sessions.values().find(|l| l.tab == Some(uid) && l.bridged.is_some()) {
            return l.id;
        }
        let id = self.live.last.saturating_add(1);
        self.live.last = id;
        let live = Live { id, status: Status::Live, doc_uid: Some(uid), tab: Some(uid), bridged: Some(Bridged::default()), ..Live::default() };
        self.live.sessions.insert(id, live);
        id
    }

    /// End document `uid`'s bridged session. False when it had none.
    fn bridge_end(&mut self, uid: u64) -> bool {
        let ids: Vec<SessionId> = self.live.sessions.values().filter(|l| l.tab == Some(uid) && l.bridged.is_some()).map(|l| l.id).collect();
        for id in &ids {
            self.live.sessions.remove(id);
        }
        !ids.is_empty()
    }

    /// The pins of the active document's bridged session (empty without one).
    pub fn bridge_pins(&self) -> &[Pin] {
        self.live().bridged.as_ref().map_or(&[], |b| b.pins.as_slice())
    }

    /// A pin was clicked on the canvas: the host hears it at its next `collab.bridge`.
    pub fn bridge_click(&mut self, pin: &str) {
        if let Some(b) = self.live_mut().and_then(|l| l.bridged.as_mut()) {
            b.clicked = Some(pin.to_string());
        }
    }
}

pub fn specs() -> Vec<crate::cmd::CommandSpec> {
    vec![super::spec!(
        "collab.bridge",
        "Show people from another app",
        "{off? (true: end it), focus? (a pin's id: the view goes to it), peers? ([{client (a number), name, color (#rrggbb), cursor ([x, y]), viewport ([x, y, w, h], page coordinates of the open page), selection ([path, …]: a path names a layer from the page, [[name, nth], …], the nth child of that name at each step)}]), pins? ([{id, label, color, at ([x, y]) or path with offset ([dx, dy] in the layer), resolved, active}])} → {session, follow, clicked (the pin clicked on the canvas since the last call, once), pins (the ids drawn), view ({center, zoom}), selection (the first selected layer: {path, origin}, or null)}; peers and pins left out stay as they are: the people another app reports on the open file show as a live session's do (cursors, selection outlines, follow with `collab.follow`; moving your view stops it). Nothing is sent anywhere; the session ends with the file or `off`. JAgentDesk (ADR-0088)",
        false,
        bridge
    )]
}
