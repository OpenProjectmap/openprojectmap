// The agent bridge (spec 06 §7.6): one stdio MCP server per project, from the bundled
// dist/mcp.cjs, run with the editor's own Node. Nothing is downloaded and nothing listens on a port.
import { join } from 'node:path';
import * as vscode from 'vscode';
import { VERSION } from 'openprojectmap';
import type { Workspace } from './workspace.js';

/** The same id as in the manifest's `mcpServerDefinitionProviders`. */
export const PROVIDER_ID = 'openprojectmap';

function definitions(
  workspace: Workspace,
  extensionPath: string,
): vscode.McpStdioServerDefinition[] {
  const settings = vscode.workspace.getConfiguration('openprojectmap.mcp');
  // The server writes docs and runs git, so an untrusted workspace gets none.
  if (!vscode.workspace.isTrusted || !settings.get<boolean>('enabled', true)) return [];
  const readOnly = settings.get<boolean>('readOnly', false) ? ['--read-only'] : [];
  return workspace.projects.map((project) => {
    const label =
      workspace.projects.length === 1
        ? 'OpenProjectMap'
        : `OpenProjectMap (${vscode.workspace.asRelativePath(project.dir)})`;
    const server = new vscode.McpStdioServerDefinition(
      label,
      process.execPath,
      [
        join(extensionPath, 'dist', 'mcp.cjs'),
        '--cwd',
        project.dir,
        '--config',
        project.configPath,
        ...readOnly,
      ],
      // The desktop editor's executable is Electron; this makes it behave as Node.
      { ELECTRON_RUN_AS_NODE: '1' },
      VERSION,
    );
    server.cwd = vscode.Uri.file(project.dir);
    return server;
  });
}

export function registerMcp(workspace: Workspace, extensionPath: string): vscode.Disposable {
  // Editors built on VS Code may not have the MCP API; the rest of the extension still works.
  if (typeof vscode.lm?.registerMcpServerDefinitionProvider !== 'function')
    return new vscode.Disposable(() => undefined);
  const changed = new vscode.EventEmitter<void>();
  const signature = (): string =>
    JSON.stringify(definitions(workspace, extensionPath).map((d) => [d.label, d.args]));
  let last = signature();
  // Tell the editor only when the servers differ, not on every doc change.
  const update = (): void => {
    const next = signature();
    if (next === last) return;
    last = next;
    changed.fire();
  };
  return vscode.Disposable.from(
    changed,
    workspace.onDidChange(update),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('openprojectmap.mcp')) update();
    }),
    vscode.lm.registerMcpServerDefinitionProvider(PROVIDER_ID, {
      onDidChangeMcpServerDefinitions: changed.event,
      provideMcpServerDefinitions: () => definitions(workspace, extensionPath),
    }),
  );
}
