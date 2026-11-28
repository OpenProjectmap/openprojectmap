// The projects of the open workspace, kept current (spec 06 §7.2). Everything else listens to
// `onDidChange`, which fires when the set of projects or one of their docs changes on disk.
import { basename } from 'node:path';
import * as vscode from 'vscode';
import { checkProject } from './check.js';
import type { CheckResult } from './check.js';
import { CONFIG_GLOB, EXCLUDE_GLOB, projectOf, projectsFrom } from './projects.js';
import type { Project } from './projects.js';

export const DEBOUNCE_MS = 250;

export class Workspace implements vscode.Disposable {
  projects: Project[] = [];
  /** The latest check of each project, by config path. */
  checks = new Map<string, CheckResult>();
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private readonly subscriptions: vscode.Disposable[] = [];
  private watchers: vscode.Disposable[] = [];
  private watching = '';
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    const configs = vscode.workspace.createFileSystemWatcher(CONFIG_GLOB);
    this.subscriptions.push(
      configs,
      configs.onDidCreate(() => this.schedule()),
      configs.onDidDelete(() => this.schedule()),
      configs.onDidChange(() => this.schedule()),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.schedule()),
      vscode.workspace.onDidSaveTextDocument((d) => {
        if (this.watches(d.uri.fsPath)) this.schedule();
      }),
      vscode.workspace.onDidGrantWorkspaceTrust(() => this.schedule()),
    );
  }

  private watches(file: string): boolean {
    return [...this.checks.values()].some((c) => c.watched.includes(file));
  }

  /** Refresh soon; several events in a row make one refresh. */
  schedule(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.refresh(), DEBOUNCE_MS);
  }

  async refresh(): Promise<void> {
    const found = await vscode.workspace.findFiles(CONFIG_GLOB, EXCLUDE_GLOB);
    this.projects = projectsFrom(found.filter((u) => u.scheme === 'file').map((u) => u.fsPath));
    const git = vscode.workspace.isTrusted;
    this.checks = new Map(this.projects.map((p) => [p.configPath, checkProject(p, { git })]));
    this.rewatch();
    await vscode.commands.executeCommand(
      'setContext',
      'openprojectmap.hasProject',
      this.projects.length > 0,
    );
    this.changed.fire();
  }

  /** Watch each doc itself, so changes made outside the editor (an agent, git) are seen too. */
  private rewatch(): void {
    const files = [...new Set([...this.checks.values()].flatMap((c) => c.watched))].sort();
    if (files.join('\n') === this.watching) return;
    this.watching = files.join('\n');
    for (const w of this.watchers) w.dispose();
    this.watchers = files.map((file) => {
      const uri = vscode.Uri.file(file);
      const watcher = vscode.workspace.createFileSystemWatcher(
        new vscode.RelativePattern(vscode.Uri.joinPath(uri, '..'), basename(file)),
      );
      watcher.onDidChange(() => this.schedule());
      watcher.onDidCreate(() => this.schedule());
      watcher.onDidDelete(() => this.schedule());
      return watcher;
    });
  }

  /** The project to act on: the only one, else the active file's, else the one the user picks. */
  async pick(placeHolder: string): Promise<Project | undefined> {
    if (this.projects.length === 0) await this.refresh();
    if (this.projects.length === 0) {
      void vscode.window.showWarningMessage(
        'No OpenProjectMap project found: the workspace has no opmap.config.json. Run `npx openprojectmap init`.',
      );
      return undefined;
    }
    if (this.projects.length === 1) return this.projects[0];
    const active = vscode.window.activeTextEditor?.document.uri.fsPath;
    const own = active === undefined ? undefined : projectOf(this.projects, active);
    if (own) return own;
    const chosen = await vscode.window.showQuickPick(
      this.projects.map((p) => ({ label: vscode.workspace.asRelativePath(p.dir), project: p })),
      { placeHolder },
    );
    return chosen?.project;
  }

  dispose(): void {
    clearTimeout(this.timer);
    for (const d of [...this.subscriptions, ...this.watchers]) d.dispose();
    this.changed.dispose();
  }
}
