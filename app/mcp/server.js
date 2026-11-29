// PrintLog's local MCP connector for Claude Desktop. Read-only, stdio only:
// Claude starts it (`node mcp-server.js`, or the PrintLog binary with ELECTRON_RUN_AS_NODE=1) and it exits
// when Claude closes the pipe. No network listener, no file writes, no printer access, no Bambu sign-in.
// Bundled by build.mjs into dist/mcp-server.js (shipped next to the app, outside app.asar).
'use strict';
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { z } = require('zod');
const data = require('./data');

/* global __PRINTLOG_VERSION__ */
const VERSION = typeof __PRINTLOG_VERSION__ === 'string' ? __PRINTLOG_VERSION__ : '0.0.0';
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

// every call reads mcp.json and the history again, so turning the switch off takes effect at once
function run(fn) {
  try {
    const { library, history } = data.readConnector();
    const out = data.clean(fn(data.readHistory(library, history), library));
    return { content: [{ type: 'text', text: JSON.stringify(out, null, 1) }] };
  } catch (e) {
    const msg = e instanceof data.ConnectorError ? e.message : `PrintLog connector error: ${e && e.message ? e.message : e}`;
    return { isError: true, content: [{ type: 'text', text: msg }] };
  }
}

function createServer() {
  const server = new McpServer({ name: 'printlog', version: VERSION }, {
    instructions: 'Read-only access to the 3D print history PrintLog keeps on this computer (Bambu Lab printers): prints, their status, filament, and local timelapse videos. Ids come from list_prints.',
  });
  server.registerTool('list_prints', {
    title: 'List prints',
    description: 'List prints from PrintLog\'s history, newest first. Optional filters: date range (from/to, YYYY-MM-DD or ISO time, by start time), status, and a model-name search. Returns id, model name, printer, start, end, status and filament data when known.',
    inputSchema: {
      from: z.string().optional().describe('Earliest start date (YYYY-MM-DD or ISO time)'),
      to: z.string().optional().describe('Latest start date (YYYY-MM-DD covers the whole day)'),
      status: z.enum(['succeeded', 'failed', 'canceled', 'any']).optional().describe('Print result; default any'),
      model: z.string().optional().describe('Part of the model / print name, case-insensitive'),
      limit: z.number().int().min(1).max(1000).optional().describe('Most prints to return (default 100)'),
    },
    annotations: { title: 'List prints', ...READ_ONLY },
  }, async (a) => run((h, lib) => data.listPrints(h, lib, a || {})));

  server.registerTool('get_print', {
    title: 'Get print details',
    description: 'Everything PrintLog holds about one print (by id from list_prints): times, status, printer, plate, filaments, slice and cloud fields, and the local path of its linked timelapse if there is one.',
    inputSchema: { id: z.string().min(1).describe('Print id from list_prints') },
    annotations: { title: 'Get print details', ...READ_ONLY },
  }, async ({ id }) => run((h, lib) => data.getPrint(h, lib, id)));

  server.registerTool('list_timelapses', {
    title: 'List timelapses',
    description: 'Timelapse videos PrintLog downloaded to this computer, each with the print it is linked to, and separately the videos that are not linked to any print (with the reason when PrintLog recorded one).',
    inputSchema: {},
    annotations: { title: 'List timelapses', ...READ_ONLY },
  }, async () => run((h, lib) => data.listTimelapses(h, lib)));

  server.registerTool('get_timelapse', {
    title: 'Get timelapse file',
    description: 'Local file path of the timelapse video linked to a print (by print id). Only files already on this computer; nothing is downloaded.',
    inputSchema: { id: z.string().min(1).describe('Print id from list_prints') },
    annotations: { title: 'Get timelapse file', ...READ_ONLY },
  }, async ({ id }) => run((h, lib) => data.getTimelapse(h, lib, id)));
  return server;
}

async function main() {
  const server = createServer();
  const transport = new StdioServerTransport();
  // Claude closed the pipe: nothing may keep running
  process.stdin.on('end', () => process.exit(0));
  process.stdin.on('close', () => process.exit(0));
  await server.connect(transport);
}

module.exports = { createServer, main };
