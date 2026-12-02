#!/usr/bin/env node
// Rewrites every character above U+00FF in emitted JavaScript as a \uXXXX escape.
//
// V8 keeps each loaded module's source text in memory as one string, and a single character
// above U+00FF (an em dash in a comment is enough) stores the whole file two bytes per
// character. The daemon held about 10 MB more source than it needed that way.
//
// The escape is lossless in comments, string literals, regular expressions, identifiers and
// untagged templates. A tag reads a template's raw text, so tagged templates are left as they are.
//
// usage: node scripts/latin1-js-output.mjs <dir> [--skip <top-level dir under <dir>>]...
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const args = process.argv.slice(2);
const roots = [];
const skip = new Set();
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--skip") skip.add(args[++i]);
  else roots.push(args[i]);
}
if (roots.length === 0) {
  console.error("usage: latin1-js-output.mjs <dir> [--skip <dir-name>]...");
  process.exit(2);
}

const WIDE = /[Ā-￿]/;

function* jsFiles(dir, top) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!(top && skip.has(entry.name)) && entry.name !== "node_modules") {
        yield* jsFiles(path.join(dir, entry.name), false);
      }
    } else if (/\.(c|m)?js$/.test(entry.name)) {
      yield path.join(dir, entry.name);
    }
  }
}

function taggedTemplateRanges(file, text) {
  const ranges = [];
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  const visit = (node) => {
    if (ts.isTaggedTemplateExpression(node)) {
      ranges.push([node.template.getStart(source), node.template.end]);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return ranges;
}

function escapeWide(file, text) {
  const ranges = taggedTemplateRanges(file, text);
  let out = "";
  let range = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    while (range < ranges.length && ranges[range][1] <= i) range++;
    const inTagged = range < ranges.length && ranges[range][0] <= i;
    if (code <= 0xff || inTagged) {
      out += text[i];
      continue;
    }
    // After an odd run of backslashes the character is already escaped ("\\—" is "—"); that
    // backslash then starts the \u escape.
    let backslashes = 0;
    while (text[i - 1 - backslashes] === "\\") backslashes++;
    out += `${backslashes % 2 === 1 ? "" : "\\"}u${code.toString(16).padStart(4, "0")}`;
  }
  return out;
}

let changed = 0;
for (const root of roots) {
  for (const file of jsFiles(root, true)) {
    const text = readFileSync(file, "utf8");
    if (!WIDE.test(text)) continue;
    writeFileSync(file, escapeWide(file, text));
    changed++;
  }
}
console.log(`latin1-js-output: rewrote ${changed} file(s)`);
