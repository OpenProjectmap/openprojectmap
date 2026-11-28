// Builds the VS Code extension into packages/vscode/dist/extension, a folder laid out as the .vsix
// is: the store manifest (manifest.json plus the CLI's version), one bundled file and the licences.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { build } from 'esbuild';
import { noticesFor } from './third-party-notices.mjs';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const out = 'packages/vscode/dist/extension';
rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}/dist`, { recursive: true });

await build({
  entryPoints: { extension: 'packages/vscode/src/extension.ts' },
  outdir: `${out}/dist`,
  outExtension: { '.js': '.cjs' },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  external: ['vscode'],
  logLevel: 'info',
  define: { __OPMAP_VERSION__: JSON.stringify(version) },
});

// The MCP server with all its dependencies in one file: the extension downloads nothing (D27).
const mcp = await build({
  entryPoints: { mcp: 'packages/mcp/src/bin.ts' },
  outdir: `${out}/dist`,
  outExtension: { '.js': '.cjs' },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  metafile: true,
  logLevel: 'info',
  define: {
    __OPMAP_VERSION__: JSON.stringify(version),
    __MCP_VERSION__: JSON.stringify(version),
  },
});
writeFileSync(`${out}/THIRD_PARTY_NOTICES.txt`, noticesFor(Object.keys(mcp.metafile.inputs)));

const manifest = JSON.parse(readFileSync('packages/vscode/manifest.json', 'utf8'));
writeFileSync(`${out}/package.json`, `${JSON.stringify({ ...manifest, version }, null, 2)}\n`);
cpSync('LICENSE', `${out}/LICENSE`);
for (const file of ['README.md']) {
  if (existsSync(`packages/vscode/${file}`)) cpSync(`packages/vscode/${file}`, `${out}/${file}`);
}
