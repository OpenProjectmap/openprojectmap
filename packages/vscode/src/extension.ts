// The extension's entry point (spec 06 §7). It makes no network request and has no telemetry.
import type * as vscode from 'vscode';
import { registerDiagnostics } from './diagnostics.js';
import { Workspace } from './workspace.js';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const workspace = new Workspace();
  context.subscriptions.push(workspace, registerDiagnostics(workspace));
  await workspace.refresh();
}

export function deactivate(): void {}
