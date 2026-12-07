// Deterministic synthetic Figma REST file JSON for the FigCraft spike (ADR-0088).
// usage: node gen-rest.mjs <out.json> [pages=20] [framesPerPage=48] [cardsPerFrame=24]
// The 1 M-node file of the wasm editor measurement (fcwasm): 20 96 88. Up to 6 card rows the output is
// byte-identical to the spike's (frames 1440 x 1080); more rows make frames taller.
import { writeFileSync } from "node:fs";

const [out, pagesArg, framesArg, cardsArg] = process.argv.slice(2);
const PAGES = Number(pagesArg ?? 20);
const FRAMES = Number(framesArg ?? 48);
const CARDS = Number(cardsArg ?? 24);
let seed = 42;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const col = () => ({ r: rnd(), g: rnd(), b: rnd(), a: 1 });
const solid = (c = col()) => ({ type: "SOLID", color: c });
const box = (x, y, width, height) => ({ x, y, width, height });
const shadow = () => ({
  type: "DROP_SHADOW",
  visible: true,
  color: { r: 0, g: 0, b: 0, a: 0.18 },
  offset: { x: 0, y: 4 },
  radius: 12,
  spread: 0,
  blendMode: "NORMAL",
});
const gradient = () => ({
  type: "GRADIENT_LINEAR",
  gradientHandlePositions: [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ],
  gradientStops: [
    { position: 0, color: col() },
    { position: 1, color: col() },
  ],
});
const words =
  "design system token layout agent review deploy canvas frame component variant prototype".split(
    " ",
  );
const sentence = (n) =>
  Array.from({ length: n }, () => words[Math.floor(rnd() * words.length)]).join(" ");

let nodes = 0;
const ID_STRIDE = CARDS * 10 + 10 > 900 ? 10_000 : 1000;
const id = (p, f, k) => `${p + 1}:${f * ID_STRIDE + (k >= 900 ? k - 900 + ID_STRIDE - 100 : k)}`;
const CARD_ROWS = Math.ceil(CARDS / 8);
const FRAME_H = CARD_ROWS <= 6 ? 1080 : 96 + CARD_ROWS * 136 + 24;
const FRAME_PITCH = FRAME_H + 40;
function card(p, f, c, x, y) {
  const k = c * 10;
  nodes += 6;
  return {
    id: id(p, f, k),
    name: `Card ${c}`,
    type: "FRAME",
    absoluteBoundingBox: box(x, y, 168, 120),
    cornerRadius: 12,
    fills: [solid({ r: 1, g: 1, b: 1, a: 1 })],
    strokes: [solid({ r: 0.88, g: 0.9, b: 0.94, a: 1 })],
    strokeWeight: 1,
    effects: [shadow()],
    clipsContent: true,
    children: [
      {
        id: id(p, f, k + 1),
        name: "Thumb",
        type: "RECTANGLE",
        absoluteBoundingBox: box(x + 8, y + 8, 152, 56),
        cornerRadius: 8,
        fills: [rnd() < 0.5 ? gradient() : solid()],
      },
      {
        id: id(p, f, k + 2),
        name: "Avatar",
        type: "ELLIPSE",
        absoluteBoundingBox: box(x + 12, y + 72, 32, 32),
        fills: [solid()],
        strokes: [solid({ r: 1, g: 1, b: 1, a: 1 })],
        strokeWeight: 2,
      },
      {
        id: id(p, f, k + 3),
        name: "Title",
        type: "TEXT",
        characters: sentence(2),
        absoluteBoundingBox: box(x + 52, y + 72, 108, 16),
        style: { fontFamily: "Inter", fontSize: 13, fontWeight: 600, lineHeightPx: 16 },
        fills: [solid({ r: 0.06, g: 0.09, b: 0.16, a: 1 })],
      },
      {
        id: id(p, f, k + 4),
        name: "Body",
        type: "TEXT",
        characters: sentence(6),
        absoluteBoundingBox: box(x + 52, y + 90, 108, 24),
        style: { fontFamily: "Inter", fontSize: 10, fontWeight: 400, lineHeightPx: 12 },
        fills: [solid({ r: 0.4, g: 0.45, b: 0.5, a: 1 })],
      },
      {
        id: id(p, f, k + 5),
        name: "Badge",
        type: "VECTOR",
        absoluteBoundingBox: box(x + 140, y + 12, 16, 16),
        fills: [solid()],
        fillGeometry: [
          { path: "M8 0L10 6L16 6L11 10L13 16L8 12L3 16L5 10L0 6L6 6Z", windingRule: "NONZERO" },
        ],
      },
    ],
  };
}
function frame(p, f) {
  const fx = (f % 8) * 1480;
  const fy = Math.floor(f / 8) * FRAME_PITCH;
  nodes += 3;
  const children = [
    {
      id: id(p, f, 900),
      name: "Header",
      type: "RECTANGLE",
      absoluteBoundingBox: box(fx, fy, 1440, 72),
      fills: [solid()],
    },
    {
      id: id(p, f, 901),
      name: "Heading",
      type: "TEXT",
      characters: `Screen ${p + 1}.${f + 1} — ${sentence(3)}`,
      absoluteBoundingBox: box(fx + 32, fy + 20, 900, 32),
      style: { fontFamily: "Inter", fontSize: 24, fontWeight: 700, lineHeightPx: 32 },
      fills: [solid({ r: 1, g: 1, b: 1, a: 1 })],
    },
  ];
  for (let c = 0; c < CARDS; c++)
    children.push(card(p, f, c, fx + 32 + (c % 8) * 176, fy + 96 + Math.floor(c / 8) * 136));
  return {
    id: id(p, f, 999),
    name: `Screen ${f + 1}`,
    type: "FRAME",
    absoluteBoundingBox: box(fx, fy, 1440, FRAME_H),
    fills: [solid({ r: 0.97, g: 0.98, b: 0.99, a: 1 })],
    effects: [shadow()],
    children,
  };
}
const pages = Array.from({ length: PAGES }, (_page, p) => {
  nodes += 1;
  return {
    id: `${p + 1}:0`,
    name: `Page ${p + 1}`,
    type: "CANVAS",
    backgroundColor: { r: 0.96, g: 0.96, b: 0.96, a: 1 },
    children: Array.from({ length: FRAMES }, (_, f) => frame(p, f)),
  };
});
const doc = {
  name: "Synthetic large file",
  lastModified: "2026-12-01T00:00:00Z",
  version: "1",
  schemaVersion: 0,
  document: { id: "0:0", name: "Document", type: "DOCUMENT", children: pages },
  components: {},
  componentSets: {},
  styles: {},
};
const text = JSON.stringify(doc);
writeFileSync(out, text);
console.log(
  JSON.stringify({ out, bytes: text.length, pages: PAGES, frames: PAGES * FRAMES, nodes }),
);
