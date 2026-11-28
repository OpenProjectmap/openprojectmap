// Checks what the packaged extension ships: copied away from the repo (so nothing can come from its
// node_modules), the bundled MCP server must start and answer, and the extension must need nothing
// but Node and `vscode`.
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { builtinModules, createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const fromMcp = createRequire(resolve('packages/mcp/package.json'));
const { Client } = fromMcp('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = fromMcp('@modelcontextprotocol/sdk/client/stdio.js');

const work = mkdtempSync(join(tmpdir(), 'opmap-vsix-'));
try {
  const ext = join(work, 'extension');
  const project = join(work, 'project');
  cpSync('packages/vscode/dist/extension', ext, { recursive: true });
  cpSync('examples/tidepool', project, { recursive: true });

  const code = readFileSync(join(ext, 'dist/extension.cjs'), 'utf8');
  const allowed = new Set(['vscode', ...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);
  for (const [, name] of code.matchAll(/\brequire\("([^"]+)"\)/g))
    if (!allowed.has(name)) throw new Error(`extension.cjs requires ${name}`);

  const client = new Client({ name: 'check-vsix', version: '1.0.0' });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [join(ext, 'dist/mcp.cjs'), '--cwd', project],
      stderr: 'ignore',
    }),
  );
  const { tools } = await client.listTools();
  const reply = await client.callTool({ name: 'check', arguments: {} });
  const version = client.getServerVersion()?.version;
  await client.close();
  const want = JSON.parse(readFileSync('package.json', 'utf8')).version;
  if (tools.length !== 11) throw new Error(`expected 11 tools, got ${tools.length}`);
  if (reply.isError) throw new Error('the check tool failed');
  if (version !== want) throw new Error(`the server says ${version}, not ${want}`);
  const notices = readFileSync(join(ext, 'THIRD_PARTY_NOTICES.txt'), 'utf8');
  for (const name of ['@modelcontextprotocol/sdk@', 'zod@'])
    if (!notices.includes(name)) throw new Error(`no licence notice for ${name}`);
  console.log(`vsix check: bundled MCP server ${version} answers with ${tools.length} tools`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
