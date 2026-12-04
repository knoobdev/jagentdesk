// Rewrites `import { Bot, type LucideIcon } from "lucide-react-native"` to one import per icon
// module (`lucide-react-native/dist/esm/icons/bot.js`). Metro does not tree-shake, so a named
// import from the package entry evaluates all ~1,640 icon modules and keeps their source in the
// startup bundle (spec 47.1: load what the screen shows). Type-only specifiers and namespace
// imports stay as written; `plugins/icons.ts` loads the full set on demand.
const fs = require("node:fs");
const path = require("node:path");

const PACKAGE = "lucide-react-native";

let cachedTable = null;

/** Export name → module path under the package, read from the installed package entry. */
function exportTable() {
  if (cachedTable) return cachedTable;
  const entry = require.resolve(`${PACKAGE}/package.json`, { paths: [__dirname] });
  const esmDir = path.join(path.dirname(entry), "dist", "esm");
  const source = fs.readFileSync(path.join(esmDir, "lucide-react-native.js"), "utf8");
  const table = new Map();
  for (const match of source.matchAll(/export \{([^}]*)\} from '\.\/([^']+)';/g)) {
    const modulePath = `${PACKAGE}/dist/esm/${match[2]}`;
    for (const part of match[1].split(",")) {
      const named = /^\s*default as (\w+)\s*$/.exec(part);
      if (named) table.set(named[1], modulePath);
    }
  }
  if (table.size < 1000) {
    throw new Error(`lucide-icon-imports: read only ${table.size} exports from ${PACKAGE}`);
  }
  cachedTable = table;
  return table;
}

module.exports = function lucideIconImports({ types: t }) {
  return {
    name: "lucide-icon-imports",
    visitor: {
      ImportDeclaration(declaration) {
        const node = declaration.node;
        if (node.source.value !== PACKAGE || node.importKind === "type") return;
        const table = exportTable();
        const kept = [];
        const replacements = [];
        for (const specifier of node.specifiers) {
          const imported =
            specifier.type === "ImportSpecifier" && specifier.importKind !== "type"
              ? (specifier.imported.name ?? specifier.imported.value)
              : null;
          const modulePath = imported ? table.get(imported) : undefined;
          if (!modulePath) {
            kept.push(specifier);
            continue;
          }
          replacements.push(
            t.importDeclaration(
              [t.importDefaultSpecifier(t.identifier(specifier.local.name))],
              t.stringLiteral(modulePath),
            ),
          );
        }
        if (replacements.length === 0) return;
        if (kept.length > 0) {
          node.specifiers = kept;
          declaration.insertAfter(replacements);
        } else {
          declaration.replaceWithMultiple(replacements);
        }
      },
    },
  };
};
