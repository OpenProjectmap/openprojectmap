// `check` results in the Problems panel (spec 06 §7.4).
import * as vscode from 'vscode';
import type { Level, Problem } from './check.js';
import type { Workspace } from './workspace.js';

const severity = (level: Level): vscode.DiagnosticSeverity =>
  level === 'error'
    ? vscode.DiagnosticSeverity.Error
    : level === 'warning'
      ? vscode.DiagnosticSeverity.Warning
      : vscode.DiagnosticSeverity.Information;

export function toDiagnostic(p: Problem): vscode.Diagnostic {
  const end = Number.MAX_SAFE_INTEGER; // the editor clamps this to the end of the line
  const range = new vscode.Range(p.line, p.column ?? 0, p.line, end);
  const d = new vscode.Diagnostic(range, p.message, severity(p.level));
  d.source = 'opmap';
  d.code = p.code;
  return d;
}

export function registerDiagnostics(workspace: Workspace): vscode.Disposable {
  const collection = vscode.languages.createDiagnosticCollection('openprojectmap');
  const show = (): void => {
    // Two projects may share a doc: show each problem of a file once.
    const files = new Map<string, Map<string, Problem>>();
    for (const check of workspace.checks.values()) {
      for (const [file, problems] of check.files) {
        const known = files.get(file) ?? new Map<string, Problem>();
        for (const p of problems) known.set(`${p.code}|${p.line}|${p.message}`, p);
        files.set(file, known);
      }
    }
    collection.clear();
    for (const [file, problems] of files)
      collection.set(vscode.Uri.file(file), [...problems.values()].map(toDiagnostic));
  };
  const subscription = workspace.onDidChange(show);
  show();
  return vscode.Disposable.from(collection, subscription);
}
