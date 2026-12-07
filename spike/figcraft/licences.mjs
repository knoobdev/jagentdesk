// Licence scan of every crate the vendored FigCraft workspace and the addon can build (all targets).
// usage: node spike/figcraft/licences.mjs <Cargo.toml>...
import { execFileSync } from "node:child_process";
const ALLOWED =
  /^(MIT|MIT-0|Apache-2\.0|Apache-2\.0 WITH LLVM-exception|BSD-[23]-Clause|0BSD|ISC|Zlib|Unicode-3\.0|Unicode-DFS-2016)$/;
const pkgs = new Map();
for (const manifest of process.argv.slice(2)) {
  const meta = JSON.parse(
    execFileSync(
      "cargo",
      ["+1.95.0", "metadata", "--format-version", "1", "--offline", "--manifest-path", manifest],
      { maxBuffer: 1 << 28 },
    ),
  );
  for (const p of meta.packages) pkgs.set(`${p.name}@${p.version}`, p);
}
// Tiny SPDX evaluator: OR = any side allowed, AND = both, parentheses; "/" is the legacy OR.
function ok(expr) {
  const toks = expr
    .replace(/\//g, " OR ")
    .replace(/\(/g, " ( ")
    .replace(/\)/g, " ) ")
    .split(/\s+/)
    .filter(Boolean);
  let i = 0;
  const atom = () => {
    if (toks[i] === "(") {
      i++;
      const v = or();
      i++;
      return v;
    }
    let id = toks[i++];
    if (toks[i] === "WITH") {
      id += ` WITH ${toks[i + 1]}`;
      i += 2;
    }
    return ALLOWED.test(id);
  };
  const and = () => {
    let v = atom();
    while (toks[i] === "AND") {
      i++;
      v = atom() && v;
    }
    return v;
  };
  const or = () => {
    let v = and();
    while (toks[i] === "OR") {
      i++;
      v = and() || v;
    }
    return v;
  };
  return or();
}
const counts = new Map();
const flagged = [];
for (const p of pkgs.values()) {
  const lic =
    p.license ?? (p.license_file ? `FILE:${p.license_file.split("/").slice(-1)[0]}` : "NONE");
  counts.set(lic, (counts.get(lic) ?? 0) + 1);
  const local = p.source == null;
  if (!lic.startsWith("FILE:") && lic !== "NONE" && ok(lic)) continue;
  flagged.push(
    `${p.name} ${p.version}  [${lic}]${local ? " (FigCraft/local)" : ""}  ${p.source ?? ""}`,
  );
}
console.log(`packages: ${pkgs.size}`);
console.log("licence expressions:");
for (const [k, v] of [...counts].sort((a, b) => b[1] - a[1])) console.log(`  ${v}\t${k}`);
console.log(`\nnot covered by MIT/Apache/BSD/ISC/Zlib/Unicode (${flagged.length}):`);
for (const f of flagged.sort()) console.log(`  ${f}`);
