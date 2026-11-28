// Runs inside the editor's extension host.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { join } = require('node:path');
const vscode = require('vscode');

const until = async (what, check, ms = 30_000) => {
  const end = Date.now() + ms;
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 200));
  }
};

/** Start the bundled server the way the extension tells the editor to, and list its tools. */
function listTools(extensionPath, project) {
  return new Promise((resolve, reject) => {
    // The editor's own executable, which on desktop is Electron acting as Node.
    const child = spawn(
      process.execPath,
      [join(extensionPath, 'dist', 'mcp.cjs'), '--cwd', project],
      { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } },
    );
    const timer = setTimeout(() => done(new Error('the MCP server did not answer')), 20_000);
    const done = (error, tools) => {
      clearTimeout(timer);
      child.kill();
      if (error) reject(error);
      else resolve(tools);
    };
    const send = (message) =>
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
    let buffer = '';
    let stderr = '';
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', done);
    child.on('exit', (code) => done(new Error(`the MCP server exited with ${code}: ${stderr}`)));
    child.stdout.on('data', (d) => {
      buffer += d;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines.filter(Boolean)) {
        const reply = JSON.parse(line);
        if (reply.id === 1) {
          send({ method: 'notifications/initialized' });
          send({ id: 2, method: 'tools/list' });
        } else if (reply.id === 2) done(null, reply.result.tools);
      }
    });
    send({
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'e2e', version: '1' },
      },
    });
  });
}

exports.run = async function run() {
  console.log(`VS Code ${vscode.version} on ${process.platform}`);
  const extension = vscode.extensions.getExtension('openprojectmap.openprojectmap');
  assert.ok(extension, 'the extension is installed');
  const project = vscode.workspace.workspaceFolders[0].uri.fsPath;

  // It must start on its own because the folder has an opmap.config.json.
  await until('activation', () => extension.isActive);

  const found = await until('problems', () => {
    const all = vscode.languages.getDiagnostics().flatMap(([, list]) => list);
    return all.some((d) => d.source === 'opmap') ? all : null;
  });
  assert.ok(
    found.some((d) => d.code === 'OPM-W501'),
    'the overdue decision is reported',
  );
  console.log('problems: ok');

  const commands = await vscode.commands.getCommands(true);
  for (const { command } of extension.packageJSON.contributes.commands)
    assert.ok(commands.includes(command), command);

  await vscode.commands.executeCommand('openprojectmap.openMap');
  await until('the map panel', () =>
    vscode.window.tabGroups.all
      .flatMap((g) => g.tabs)
      .some((t) => t.input instanceof vscode.TabInputWebview && t.label === 'Tidepool: map'),
  );
  console.log('map panel: ok');

  assert.equal(typeof vscode.lm?.registerMcpServerDefinitionProvider, 'function');
  const tools = await listTools(extension.extensionPath, project);
  assert.equal(tools.length, 11);
  console.log('bundled MCP server: ok');
};
