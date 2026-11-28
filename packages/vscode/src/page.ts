// The map as the panel shows it (spec 06 §7.3). No `vscode` import.
import { buildData, renderMap } from 'openprojectmap';
import type { Project } from './projects.js';

export interface Page {
  title: string;
  html: string;
  /** Equal for two builds that differ only in their time stamp. */
  key: string;
}

/**
 * The page `opmap build` writes, with the same hash-based CSP: the extension adds no script and no
 * source to it. `embedded` only adds a meta tag the page's own script reads.
 */
export function mapPage(project: Project, options: { git: boolean }): Page {
  const { data, config } = buildData({
    cwd: project.dir,
    configPath: project.configPath,
    tz: 'local',
    ...(options.git ? {} : { git: false }),
  });
  const { html } = renderMap(data, config.theme, { locale: config.locale, embedded: true });
  return {
    title: data.project.title,
    html,
    key: JSON.stringify({ ...data, generatedAt: '', theme: config.theme, locale: config.locale }),
  };
}
