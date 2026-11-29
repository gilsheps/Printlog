import { build } from 'esbuild';
import fs from 'fs';
// the parser also runs inside a Web Worker: bundle it separately and embed it as a string
const wk = await build({ entryPoints: ['src/worker.js'], bundle: true, minify: true, format: 'iife', target: ['chrome100','edge100'], write: false, legalComments: 'none' });
const r = await build({ define: { __WORKER_SRC__: JSON.stringify(wk.outputFiles[0].text) }, entryPoints: ['src/app.js'], bundle: true, minify: true, format: 'iife', target: ['chrome100','edge100'], write: false, legalComments: 'none', loader: { '.py': 'text' } });
const js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const tpl = fs.readFileSync('src/template.html', 'utf8');
const out = tpl.replace('/*APP*/', () => js);
fs.mkdirSync('dist', { recursive: true });
fs.writeFileSync('dist/shelf.html', out);
console.log('built', (out.length/1024).toFixed(0)+'KB');
// the local MCP connector for Claude Desktop: one CommonJS file, run by Node or by the app binary with
// ELECTRON_RUN_AS_NODE=1 (shipped via extraResources, outside app.asar; the SDK is a devDependency only)
const ver = JSON.parse(fs.readFileSync('package.json', 'utf8')).version;
const mcp = await build({ entryPoints: ['app/mcp/cli.js'], bundle: true, minify: true, platform: 'node', format: 'cjs', target: ['node18'], outfile: 'dist/mcp-server.js', legalComments: 'none', define: { __PRINTLOG_VERSION__: JSON.stringify(ver) }, metafile: true });
console.log('built mcp-server.js', (Object.values(mcp.metafile.outputs)[0].bytes/1024).toFixed(0)+'KB');
