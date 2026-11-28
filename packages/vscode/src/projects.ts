// Which folders of the workspace are OpenProjectMap projects (spec 06 §7.2). No `vscode` import, so
// it is tested as plain code.
import { dirname, isAbsolute, relative, sep } from 'node:path';

export const CONFIG_GLOB = '**/opmap.config.json';
export const EXCLUDE_GLOB = '**/{node_modules,.git,dist}/**';
/** More than this and the workspace is a fixtures tree, not a set of projects. */
export const MAX_PROJECTS = 25;

export interface Project {
  /** The folder that holds opmap.config.json. */
  dir: string;
  configPath: string;
}

/** One project per config file, the outermost first, then by path. */
export function projectsFrom(configPaths: readonly string[]): Project[] {
  // Either separator: Windows paths can hold both.
  const depth = (p: string): number => p.split(/[\\/]/).length;
  return [...new Set(configPaths)]
    .sort((a, b) => depth(a) - depth(b) || a.localeCompare(b))
    .slice(0, MAX_PROJECTS)
    .map((configPath) => ({ dir: dirname(configPath), configPath }));
}

const within = (dir: string, file: string): boolean => {
  const rel = relative(dir, file);
  return rel !== '' && !rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel);
};

/** The project that holds a file: the deepest one, when projects are nested. */
export function projectOf(projects: readonly Project[], file: string): Project | undefined {
  return projects.filter((p) => within(p.dir, file)).sort((a, b) => b.dir.length - a.dir.length)[0];
}
