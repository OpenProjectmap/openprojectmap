// The map panel (spec 06 §7.3): one webview per project, rebuilt when its docs change.
import * as vscode from 'vscode';
import { mapPage } from './page.js';
import type { Project } from './projects.js';
import type { Workspace } from './workspace.js';

export const VIEW_TYPE = 'openprojectmap.map';

interface Open {
  panel: vscode.WebviewPanel;
  project: Project;
  key: string;
  /** The last rebuild failed, and the reader has been told. */
  failed: boolean;
}

export class MapPanels implements vscode.Disposable {
  private readonly open = new Map<string, Open>();
  private readonly subscription: vscode.Disposable;

  constructor(private readonly workspace: Workspace) {
    this.subscription = workspace.onDidChange(() => {
      for (const entry of this.open.values()) this.update(entry);
    });
  }

  async show(): Promise<void> {
    const project = await this.workspace.pick('Open the map of which project?');
    if (!project) return;
    const existing = this.open.get(project.configPath);
    if (existing) {
      existing.panel.reveal();
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      VIEW_TYPE,
      'Project map',
      vscode.ViewColumn.Active,
      // The page is self-contained: it needs its own script and nothing from the disk.
      { enableScripts: true, localResourceRoots: [] },
    );
    const entry: Open = { panel, project, key: '', failed: false };
    this.open.set(project.configPath, entry);
    panel.onDidDispose(() => this.open.delete(project.configPath));
    if (!this.update(entry)) panel.dispose();
  }

  /** Rebuild one panel. On a failure the last good map stays. Returns whether a map is shown. */
  private update(entry: Open): boolean {
    try {
      const page = mapPage(entry.project, { git: vscode.workspace.isTrusted });
      entry.failed = false;
      if (page.key !== entry.key) {
        entry.key = page.key;
        entry.panel.title = `${page.title}: map`;
        entry.panel.webview.html = page.html;
      }
      return true;
    } catch (e) {
      if (!entry.failed) {
        const why = e instanceof Error ? e.message : String(e);
        void vscode.window.showWarningMessage(
          entry.key === ''
            ? `OpenProjectMap could not build the map: ${why}`
            : `OpenProjectMap is still showing the last good map. It could not rebuild: ${why}`,
        );
      }
      entry.failed = true;
      return entry.key !== '';
    }
  }

  dispose(): void {
    this.subscription.dispose();
    for (const entry of [...this.open.values()]) entry.panel.dispose();
  }
}
