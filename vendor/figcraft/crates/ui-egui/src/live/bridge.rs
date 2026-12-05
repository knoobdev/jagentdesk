//! JAgentDesk (ADR-0088): the pins another app's comment threads put on the open page
//! (`collab.bridge {pins}`), drawn as speech-bubble markers whose point sits on the spot. Clicking
//! one tells the host at its next `collab.bridge`. The people it reports are drawn by the live
//! session's own code (cursors, outlines, the follow frame).

use egui::{Align2, CornerRadius, Pos2, Rect, Stroke, vec2};

use crate::FigApp;
use crate::theme::{Tokens, semibold};

/// A pin's size on screen (it doesn't scale with the zoom).
const SIZE: f32 = 24.0;

fn pin_rect(tip: Pos2, size: f32) -> Rect {
    Rect::from_min_size(Pos2::new(tip.x, tip.y - size), vec2(size, size))
}

/// The pins on the canvas; a click on one is handed to the session for the host.
pub fn draw(app: &mut FigApp, painter: &egui::Painter, ctx: &egui::Context) {
    if app.session.bridge_pins().is_empty() {
        return;
    }
    let t = Tokens::get(ctx);
    let hover = ctx.input(|i| i.pointer.hover_pos()).filter(|p| app.canvas.rect.contains(*p));
    let clicked = ctx.input(|i| i.pointer.primary_clicked());
    let mut hit = None;
    for pin in app.session.bridge_pins() {
        let tip = app.to_screen(pin.at.0, pin.at.1);
        let size = if pin.active { SIZE + 6.0 } else { SIZE };
        let r = pin_rect(tip, size);
        if !app.canvas.rect.intersects(r) {
            continue;
        }
        let mut fill = super::color(&pin.color);
        if pin.resolved {
            fill = t.text_tertiary;
        }
        let corners = CornerRadius { nw: (size / 2.0) as u8, ne: (size / 2.0) as u8, se: (size / 2.0) as u8, sw: 0 };
        painter.rect_filled(r.expand(2.0), corners, t.panel);
        painter.rect_filled(r, corners, fill);
        if pin.active {
            painter.rect_stroke(r.expand(3.0), corners, Stroke::new(2.0, t.accent), egui::StrokeKind::Outside);
        }
        painter.text(r.center(), Align2::CENTER_CENTER, &pin.label, semibold(11.0), super::text_on(fill));
        if hover.is_some_and(|h| r.contains(h)) {
            hit = Some(pin.id.clone());
        }
    }
    if let (true, Some(id)) = (clicked, hit) {
        app.session.bridge_click(&id);
    }
}
