"use strict";
// @jagentdesk/figcraft-native loader (ADR-0088). One prebuilt module per OS/arch, laid out like
// better-sqlite3's prebuilds: prebuilds/<platform>-<arch>/figcraft-native.node. CI builds the six
// targets; `npm run build` here builds the host's. JAGENTDESK_FIGCRAFT_NATIVE points at another
// build (tests). The module is only required when the FigCraft built-in is on and first used
// (spec 47.1): nothing imports this file at daemon start.
const { locate } = require("./locate.js");

module.exports = require(locate());
