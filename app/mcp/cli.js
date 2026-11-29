// Entry point of the bundled dist/mcp-server.js (see build.mjs).
'use strict';
require('./server').main().catch((e) => { console.error('printlog mcp:', e && e.message); process.exit(1); });
