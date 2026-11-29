// Packs the Claude connector as a node-type .mcpb (Claude Desktop: double-click to add).
// Run with `npm run mcpb` (after build.mjs made dist/mcp-server.js). Output: release/PrintLog-<version>.mcpb
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';

const version = JSON.parse(fs.readFileSync('package.json', 'utf8')).version;
const server = 'dist/mcp-server.js';
if (!fs.existsSync(server)) throw new Error(`${server} missing: run node build.mjs first`);
const stage = 'dist/mcpb';
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(path.join(stage, 'server'), { recursive: true });
const manifest = JSON.parse(fs.readFileSync('app/mcp/manifest.json', 'utf8'));
manifest.version = version;
fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2));
fs.copyFileSync(server, path.join(stage, 'server', 'mcp-server.js'));
fs.copyFileSync('build/icon.png', path.join(stage, 'icon.png'));
fs.mkdirSync('release', { recursive: true });
const out = path.join('release', `PrintLog-${version}.mcpb`);
const cli = path.join('node_modules', '@anthropic-ai', 'mcpb', 'dist', 'cli', 'cli.js');
execFileSync(process.execPath, [cli, 'validate', path.join(stage, 'manifest.json')], { stdio: 'inherit' });
execFileSync(process.execPath, [cli, 'pack', stage, out], { stdio: 'inherit' });
console.log('built', out);
