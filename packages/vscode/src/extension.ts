// The extension's entry point (spec 06 §7). It makes no network request and has no telemetry.
import * as vscode from 'vscode';
import { registerDiagnostics } from './diagnostics.js';
import { MapPanels } from './panel.js';
import { Workspace } from './workspace.js';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const workspace = new Workspace();
  const panels = new MapPanels(workspace);
  context.subscriptions.push(
    workspace,
    registerDiagnostics(workspace),
    panels,
    vscode.commands.registerCommand('openprojectmap.openMap', () => panels.show()),
  );
  await workspace.refresh();
}

export function deactivate(): void {}
