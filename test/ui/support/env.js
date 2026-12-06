// Shared constants for the UI suite (ports, paths, the mock account).
'use strict';
const path = require('path');

const ROOT = path.resolve(__dirname, '../../..');
const PORT = +process.env.PRINTLOG_UI_PORT || 18791; // the page + same-origin proxy
// another port = another run at the same time: its own build, results and screenshots (.out-<port>, shots-<port>)
const TAG = process.env.PRINTLOG_UI_PORT ? '-' + PORT : '';
const OUT = path.join(__dirname, '..', '.out' + TAG); // build output of this suite (gitignored)
const MOCK_PORT = PORT + 1; // mobile/test/mock-bambu.js
const BASE = `http://localhost:${PORT}`;

// the mock's token: deterministic (see mobile/test/mock-bambu.js), its payload names user u_1000001
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const TOKEN = `${b64({ alg: 'none' })}.${b64({ username: 'u_1000001' })}.test`;
const PRINTERS = [
  { serial: '01P00TEST000001', name: 'Workshop P2S', model: 'P2S' },
  { serial: '03A00TEST000002', name: 'Desk A1', model: 'A1' },
];

module.exports = { ROOT, OUT, PORT, MOCK_PORT, BASE, TOKEN, PRINTERS, SHOTS: path.join(__dirname, '..', 'shots' + TAG) };
