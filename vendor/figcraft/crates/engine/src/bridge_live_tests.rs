//! JAgentDesk (ADR-0088): presence another app reports (`collab.bridge`) shows as a live session's
//! people do, without a link, and follows like them.

use figcraft_doc::NodeId;
use serde_json::{Value, json};

use crate::Session;

fn id(v: &Value) -> NodeId {
    NodeId(v["id"].as_u64().unwrap())
}

fn file() -> (Session, NodeId, NodeId) {
    let mut s = Session::new();
    let f = id(&s.execute("frame.create", &json!({"x": 0, "y": 0, "width": 300, "height": 200, "name": "Card"})).unwrap());
    s.execute("shape.rectangle", &json!({"parent": f, "x": 10, "y": 10, "width": 40, "height": 40})).unwrap();
    let r = id(&s.execute("shape.rectangle", &json!({"parent": f, "x": 60, "y": 10, "width": 40, "height": 40})).unwrap());
    s.execute("node.set", &json!({"ids": [r], "props": {"name": "Badge"}})).unwrap();
    (s, f, r)
}

#[test]
fn bridged_people_show_their_cursor_and_the_layers_they_select_by_path() {
    let (mut s, f, r) = file();
    let name = s.doc().unwrap().node(f).unwrap().name.clone();
    let answer = s
        .execute(
            "collab.bridge",
            &json!({"peers": [{"client": 3, "name": "Ada", "color": "#e5484d", "cursor": [40, 50], "selection": [[[name, 0], ["Badge", 0]], [["Nope", 0]]]}]}),
        )
        .unwrap();
    assert!(answer["session"].as_u64().is_some());
    let live = s.live();
    assert_eq!(live.peers.get(&3).map(|p| p.name.as_str()), Some("Ada"));
    let p = live.presence.get(&3).unwrap();
    assert_eq!(p.selection.as_deref(), Some(&[r][..]), "the path that names a layer, not the one that doesn't");
    assert_eq!(p.cursor.map(|c| (c.1, c.2)), Some((40.0, 50.0)));
    assert!(s.live_shared(), "their layers are this document's");
    // Called again with fewer people: those gone are gone, in the same session.
    let again = s.execute("collab.bridge", &json!({"peers": []})).unwrap();
    assert_eq!(again["session"], answer["session"]);
    assert!(s.live().peers.is_empty());
}

#[test]
fn following_a_bridged_person_moves_with_them_until_you_move() {
    let (mut s, _, _) = file();
    let at = |x: f64| json!({"peers": [{"client": 4, "name": "Hana", "color": "#3e63dd", "viewport": [x, 0, 600, 400]}]});
    s.execute("collab.bridge", &at(100.0)).unwrap();
    s.execute("collab.follow", &json!({"client": 4})).unwrap();
    let cx = s.ds().unwrap().view.cx;
    s.execute("collab.bridge", &at(1100.0)).unwrap();
    assert!(s.ds().unwrap().view.cx > cx, "the view goes where they went");
    s.live_sync();
    assert_eq!(s.live().follow, Some(4), "their move isn't yours");
    s.ds_mut().unwrap().view.zoom *= 2.0;
    s.live_sync();
    assert_eq!(s.live().follow, None, "zooming yourself stops following");
    assert_eq!(s.execute("collab.bridge", &at(0.0)).unwrap()["follow"], Value::Null);
}

#[test]
fn pins_land_on_their_layer_and_a_click_is_told_once() {
    let (mut s, f, _) = file();
    let name = s.doc().unwrap().node(f).unwrap().name.clone();
    s.execute(
        "collab.bridge",
        &json!({"pins": [{"id": "c1", "label": "1", "path": [[name, 0], ["Badge", 0]], "offset": [5, 5]}, {"id": "c2", "label": "2", "at": [-50, -50]}, {"id": "c3", "path": [["Nope", 0]]}]}),
    )
    .unwrap();
    let pins = s.bridge_pins().to_vec();
    assert_eq!(pins.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), ["c1", "c2"], "a pin whose layer isn't here isn't drawn");
    assert!(pins[0].at.0 > 60.0 && pins[0].at.1 > 10.0, "inside its layer");
    s.bridge_click("c2");
    assert_eq!(s.execute("collab.bridge", &json!({})).unwrap()["clicked"], "c2");
    assert_eq!(s.execute("collab.bridge", &json!({})).unwrap()["clicked"], Value::Null);
    assert_eq!(s.bridge_pins().len(), 2, "pins left out stay");
    // Going to a pin centres the view on it.
    let went = s.execute("collab.bridge", &json!({"focus": "c2"})).unwrap();
    assert_eq!(went["view"]["center"], json!([-50.0, -50.0]));
}

#[test]
fn the_answer_names_the_selected_layer_by_the_path_a_peer_selection_uses() {
    let (mut s, f, r) = file();
    s.execute("select.set", &json!({"ids": [r]})).unwrap();
    let answer = s.execute("collab.bridge", &json!({})).unwrap();
    let path = answer["selection"]["path"].clone();
    assert_eq!(path[1], json!(["Badge", 0]));
    let page = s.ds().unwrap().page;
    assert_eq!(crate::live::bridge_resolve(&s.doc().unwrap().clone(), page, &path), Some(r));
    assert!(answer["selection"]["origin"][0].as_f64().unwrap() >= 60.0);
    let _ = f;
}

#[test]
fn a_bridged_session_ends_with_off_or_its_file_without_a_message() {
    let (mut s, _, _) = file();
    s.execute("collab.bridge", &json!({"peers": [{"client": 1, "name": "A", "color": "#000000"}]})).unwrap();
    assert_eq!(s.execute("collab.bridge", &json!({"off": true})).unwrap()["ended"], true);
    assert!(s.live().peers.is_empty());
    s.execute("collab.bridge", &json!({"peers": [{"client": 1, "name": "A", "color": "#000000"}]})).unwrap();
    s.execute("file.close", &json!({"force": true})).unwrap();
    s.live_sync();
    assert!(s.live.iter().next().is_none(), "the session went with its file");
    assert_eq!(s.message, None);
}

#[test]
fn a_bridged_session_leaves_the_file_editable_and_unshared() {
    let (mut s, f, _) = file();
    s.execute("collab.bridge", &json!({"peers": [{"client": 2, "name": "B", "color": "#000000", "cursor": [1, 1]}]})).unwrap();
    let uid = s.ds().unwrap().uid;
    assert_eq!(s.live_read_only(uid), None, "not \"Publishing…\"");
    assert_eq!(s.live().shared(), None, "no live mark on the tab");
    let before = s.doc().unwrap().node(f).unwrap().transform;
    s.execute("node.set", &json!({"ids": [f], "props": {"x": 40}})).unwrap();
    s.live_sync();
    assert_ne!(s.doc().unwrap().node(f).unwrap().transform, before, "the edit stays");
    assert!(s.undo().unwrap(), "undo is the file's own");
}
