// Builds mobile/www/index.html for the Android app: the desktop renderer (../build.mjs → dist/shelf.html)
// with the phone's `shelfNative` layer (src/native-mobile.js) running first, in <head>.
import { build } from 'esbuild';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.join(here, '..');
execFileSync(process.execPath, ['build.mjs'], { cwd: repo, stdio: 'inherit' });
const version = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8')).version; // same as the desktop app
const r = await build({
  entryPoints: [path.join(here, 'src/native-mobile.js')], bundle: true, minify: true, format: 'iife',
  target: ['chrome100'], write: false, legalComments: 'none', define: { __VERSION__: JSON.stringify(version), __BAMBU_TEST_BASE__: JSON.stringify(process.env.PRINTLOG_BAMBU_TEST_BASE || '') },
});
const js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
let html = fs.readFileSync(path.join(repo, 'dist/shelf.html'), 'utf8');
if (!html.includes('</head>')) throw new Error('dist/shelf.html has no </head>');
// the phone: no pinch-zoom of the whole page, content kept clear of the status/navigation bars
html = html.replace(/<meta name="viewport"[^>]*>/, '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">');
// Android draws the app edge to edge: keep it clear of the status and navigation bars
// (Capacitor's SystemBars sets --safe-area-inset-*; env() is the fallback)
const PHONE_CSS = `:root{--sat:var(--safe-area-inset-top,env(safe-area-inset-top,0px));--sab:var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px))}
#root{box-sizing:border-box;padding-top:var(--sat);padding-bottom:var(--sab);padding-left:var(--safe-area-inset-left,env(safe-area-inset-left,0px));padding-right:var(--safe-area-inset-right,env(safe-area-inset-right,0px))}
.dialog,.modal-wrap{padding-top:calc(10px + var(--sat));padding-bottom:calc(10px + var(--sab));padding-left:calc(10px + var(--safe-area-inset-left,env(safe-area-inset-left,0px)));padding-right:calc(10px + var(--safe-area-inset-right,env(safe-area-inset-right,0px)))}
#toasts{bottom:calc(18px + var(--sab))}`;
html = html.replace('</head>', () => `<style>${PHONE_CSS}</style>\n<script>${js}</script>\n</head>`);
fs.mkdirSync(path.join(here, 'www'), { recursive: true });
fs.writeFileSync(path.join(here, 'www/index.html'), html);
if (process.env.PRINTLOG_BAMBU_TEST_BASE) console.warn('TEST BUILD: Bambu API ->', process.env.PRINTLOG_BAMBU_TEST_BASE);
console.log('mobile built', (html.length / 1024).toFixed(0) + 'KB', `(native layer ${(js.length / 1024).toFixed(0)}KB)`);
