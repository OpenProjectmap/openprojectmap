// Turns `check` results into per-file problems (spec 06 §7.4). No `vscode` import.
import { resolve } from 'node:path';
import { buildData, loadConfig } from 'openprojectmap';
import type { Diagnostic, ResolvedConfig } from 'openprojectmap';
import type { Project } from './projects.js';

export type Level = 'error' | 'warning' | 'info';

export interface Problem {
  code: string;
  level: Level;
  message: string;
  /** 0-based, as editors count. */
  line: number;
  /** 0-based, or null for the whole line. */
  column: number | null;
}

export interface CheckResult {
  /** Problems by absolute file path. */
  files: Map<string, Problem[]>;
  /** The files whose change calls for a new check. */
  watched: string[];
}

export const watchedFiles = (config: ResolvedConfig): string[] =>
  [
    config.configPath,
    config.docs.roadmap,
    config.docs.decisions,
    config.docs.changelog,
    ...config.tracks.map((t) => t.file),
  ].filter((f): f is string => f !== null);

export function problemOf(d: Diagnostic): Problem {
  return {
    code: d.code,
    level: d.severity,
    message: d.hint ? `${d.message}\nFix: ${d.hint}` : d.message,
    line: Math.max(0, (d.line ?? 1) - 1),
    column: d.column === undefined ? null : Math.max(0, d.column - 1),
  };
}

const add = (files: Map<string, Problem[]>, file: string, p: Problem): void => {
  const list = files.get(file);
  if (list) list.push(p);
  else files.set(file, [p]);
};

/**
 * Check a project as `opmap check` does. A config or file problem that stops the parse becomes one
 * problem on the config file, so it still shows in the Problems panel.
 */
export function checkProject(project: Project, options: { git: boolean }): CheckResult {
  const files = new Map<string, Problem[]>();
  try {
    const config = loadConfig({ cwd: project.dir, configPath: project.configPath });
    const { data } = buildData({
      cwd: project.dir,
      configPath: project.configPath,
      tz: 'local',
      ...(options.git ? {} : { git: false }),
    });
    for (const d of data.diagnostics) {
      add(
        files,
        d.file === undefined ? project.configPath : resolve(config.root, d.file),
        problemOf(d),
      );
    }
    return { files, watched: watchedFiles(config) };
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    add(files, project.configPath, {
      code: typeof code === 'string' ? code : 'OPM-E003',
      level: 'error',
      message: e instanceof Error ? e.message : String(e),
      line: 0,
      column: null,
    });
    return { files, watched: [project.configPath] };
  }
}
