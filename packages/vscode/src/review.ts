// Show a change as a diff, ask, and only then write it (spec 06 §7.5). The write is refused if the
// file no longer reads as it did in the preview.
import { relative } from 'node:path';
import * as vscode from 'vscode';
import { loadConfig } from 'openprojectmap';
import type { EditResult, EditTexts, OpContext } from 'openprojectmap';
import { watchedFiles } from './check.js';
import type { Project } from './projects.js';
import type { Workspace } from './workspace.js';

export const PREVIEW_SCHEME = 'opmap-preview';
export const APPLY = 'Apply';
export const CANCEL = 'Cancel';

/** The two sides of the open previews, read by the editor through this provider. */
export class Previews implements vscode.TextDocumentContentProvider, vscode.Disposable {
  private readonly texts = new Map<string, string>();
  private count = 0;
  private readonly registration: vscode.Disposable;

  constructor() {
    this.registration = vscode.workspace.registerTextDocumentContentProvider(PREVIEW_SCHEME, this);
  }

  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.texts.get(uri.toString()) ?? '';
  }

  /** A pair of read-only documents; call `drop` when the diff is closed. */
  add(name: string, before: string, after: string): { left: vscode.Uri; right: vscode.Uri } {
    const id = ++this.count;
    const side = (which: string, text: string): vscode.Uri => {
      const uri = vscode.Uri.from({
        scheme: PREVIEW_SCHEME,
        path: `/${id}/${which}/${name.split('/').pop() ?? name}`,
      });
      this.texts.set(uri.toString(), text);
      return uri;
    };
    return { left: side('now', before), right: side('after', after) };
  }

  drop(...uris: vscode.Uri[]): void {
    for (const uri of uris) this.texts.delete(uri.toString());
  }

  dispose(): void {
    this.texts.clear();
    this.registration.dispose();
  }
}

/** The first doc of the project with unsaved changes in the editor, if any. */
function unsaved(project: Project): string | undefined {
  const config = loadConfig({ cwd: project.dir, configPath: project.configPath });
  const docs = new Set(watchedFiles(config));
  const dirty = vscode.workspace.textDocuments.find((d) => d.isDirty && docs.has(d.uri.fsPath));
  return dirty ? relative(project.dir, dirty.uri.fsPath) : undefined;
}

async function closeDiff(right: vscode.Uri): Promise<void> {
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      const input = tab.input;
      if (
        input instanceof vscode.TabInputTextDiff &&
        input.modified.toString() === right.toString()
      )
        await vscode.window.tabGroups.close(tab);
    }
  }
}

export interface Change {
  /** What the change does, such as `0.2.0-D3 → done`. */
  summary: string;
  run: (ctx: OpContext) => EditResult;
}

/**
 * Preview, confirm, apply. Returns true when the file was written. Errors from the editor (an edit
 * that would add a problem, a changed file) are thrown for the caller to show.
 */
export async function reviewAndApply(
  workspace: Workspace,
  previews: Previews,
  project: Project,
  change: Change,
): Promise<boolean> {
  const requireSaved = (): boolean => {
    const file = unsaved(project);
    if (file === undefined) return true;
    void vscode.window.showWarningMessage(`Save ${file} first, then run the command again.`);
    return false;
  };
  if (!requireSaved()) return false;

  // The same time for the preview and the write, so both give the same text.
  const ctx: OpContext = {
    cwd: project.dir,
    configPath: project.configPath,
    now: new Date().toISOString(),
  };
  let texts: EditTexts | undefined;
  const preview = change.run({ ...ctx, dryRun: true, onEdit: (t) => (texts = t) });
  if (!preview.changed || !texts) {
    void vscode.window.showInformationMessage(
      `Nothing to change: ${preview.path} already says so.`,
    );
    return false;
  }

  const sides = previews.add(preview.path, texts.before, texts.after);
  try {
    await vscode.commands.executeCommand(
      'vscode.diff',
      sides.left,
      sides.right,
      `Preview: ${change.summary} (${preview.path})`,
      { preview: true },
    );
    // A list at the top leaves the diff readable, which a modal dialog would not.
    const answer = await vscode.window.showQuickPick([APPLY, CANCEL], {
      title: `${change.summary}: write this change to ${preview.path}?`,
      ignoreFocusOut: true,
    });
    if (answer !== APPLY || !requireSaved()) return false;
    change.run({ ...ctx, expectSource: texts.before });
  } finally {
    await closeDiff(sides.right);
    previews.drop(sides.left, sides.right);
  }
  await workspace.refresh();
  void vscode.window.showInformationMessage(`${change.summary}: ${preview.path} updated.`);
  return true;
}
