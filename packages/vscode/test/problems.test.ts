import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as git from '../../../src/node/git.js';
import { checkProject, problemOf } from '../src/check.js';
import { activate } from '../src/extension.js';
import { projectOf, projectsFrom } from '../src/projects.js';
import { DEBOUNCE_MS } from '../src/workspace.js';
import { DiagnosticSeverity, reset, state } from './fake-vscode.js';

let root: string;
const subscriptions: { dispose(): void }[] = [];
const start = () => activate({ subscriptions, extensionPath: '/ext' } as never);

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'opmap-vsc-')));
  cpSync('examples/tidepool', join(root, 'tidepool'), { recursive: true });
  reset(root);
});
afterEach(() => {
  subscriptions.splice(0).forEach((s) => s.dispose());
  rmSync(root, { recursive: true, force: true });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const roadmap = () => join(root, 'tidepool', 'docs', 'project', 'ROADMAP.md');

/** Break the first deliverable row of the example with a status word nobody knows. */
function breakStatus(): number {
  const lines = readFileSync(roadmap(), 'utf8').split('\n');
  const at = lines.findIndex((l) => /^\| \S+-D\d+ .*\| todo \|/.test(l));
  expect(at).toBeGreaterThan(-1);
  lines[at] = (lines[at] ?? '').replace('| todo |', '| someday |');
  writeFileSync(roadmap(), lines.join('\n'));
  return at;
}

describe('projects (0.7.0-D1)', () => {
  it('is one project per config file, and a file belongs to the deepest one', () => {
    const list = projectsFrom(['/w/a/b/opmap.config.json', '/w/a/opmap.config.json']);
    expect(list.map((p) => p.dir)).toEqual(['/w/a', '/w/a/b']);
    expect(projectOf(list, '/w/a/b/ROADMAP.md')?.dir).toBe('/w/a/b');
    expect(projectOf(list, '/w/a/ROADMAP.md')?.dir).toBe('/w/a');
    expect(projectOf(list, '/w/ab/ROADMAP.md')).toBeUndefined();
  });
});

describe('problems (0.7.0-D3)', () => {
  it('counts lines from zero and adds the fix hint to the message', () => {
    expect(
      problemOf({
        code: 'OPM-W201',
        severity: 'warning',
        message: 'Bad.',
        hint: 'Fix it',
        line: 7,
      }),
    ).toEqual({
      code: 'OPM-W201',
      level: 'warning',
      message: 'Bad.\nFix: Fix it',
      line: 6,
      column: null,
    });
  });

  it('puts a problem on the file and line it is about', async () => {
    const line = breakStatus();
    await start();
    const found = state.problems.get(roadmap())?.find((d) => d.message.includes('someday'));
    expect(found?.range.startLine).toBe(line);
    expect(found?.severity).toBe(DiagnosticSeverity.Warning);
    expect(found?.message).toContain('\nFix: ');
    expect(found?.source).toBe('opmap');
    expect(state.context.get('openprojectmap.hasProject')).toBe(true);
  });

  it('checks again after a doc changes on disk, and clears a fixed problem', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const original = readFileSync(roadmap(), 'utf8');
    await start();
    const has = () =>
      (state.problems.get(roadmap()) ?? []).some((d) => d.message.includes('someday'));
    expect(has()).toBe(false);
    const watcher = state.watchers.find(
      (w) => typeof w.pattern !== 'string' && w.pattern.pattern === 'ROADMAP.md',
    );
    breakStatus();
    watcher?.change.fire(undefined as never);
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS + 1);
    expect(has()).toBe(true);
    writeFileSync(roadmap(), original);
    state.saved.fire({ uri: { fsPath: roadmap() } as never });
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS + 1);
    expect(has()).toBe(false);
  });

  it('reports a config it cannot load as a problem on the config file', () => {
    const configPath = join(root, 'tidepool', 'opmap.config.json');
    writeFileSync(configPath, '{ nope');
    const result = checkProject({ dir: join(root, 'tidepool'), configPath }, { git: false });
    expect(result.files.get(configPath)?.[0]).toMatchObject({ code: 'OPM-E003', level: 'error' });
    expect(result.watched).toEqual([configPath]);
  });

  it('does not run git in an untrusted workspace', async () => {
    const gather = vi.spyOn(git, 'gatherGit');
    const config = join(root, 'tidepool', 'opmap.config.json');
    writeFileSync(
      config,
      readFileSync(config, 'utf8').replace('"enabled": false', '"enabled": true'),
    );
    state.trusted = false;
    await start();
    expect(gather).not.toHaveBeenCalled();
    state.trusted = true;
    subscriptions.splice(0).forEach((s) => s.dispose());
    await start();
    expect(gather).toHaveBeenCalled();
  });
});
