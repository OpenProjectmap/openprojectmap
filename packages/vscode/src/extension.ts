// The extension's entry point (spec 06 §7). It makes no network request and has no telemetry.
import * as vscode from 'vscode';
import { registerCommands } from './commands.js';
import { registerDiagnostics } from './diagnostics.js';
import { registerMcp } from './mcp.js';
import { MapPanels } from './panel.js';
import { Previews } from './review.js';
import { Workspace } from './workspace.js';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const workspace = new Workspace();
  const panels = new MapPanels(workspace);
  const previews = new Previews();
  context.subscriptions.push(
    workspace,
    previews,
    registerCommands(workspace, previews),
    registerDiagnostics(workspace),
    registerMcp(workspace, context.extensionPath),
    panels,
    vscode.commands.registerCommand('openprojectmap.openMap', () => panels.show()),
  );
  await workspace.refresh();
}

export function deactivate(): void {}
