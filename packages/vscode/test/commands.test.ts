import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { activate } from '../src/extension.js';
import { APPLY, CANCEL } from '../src/review.js';
import { DiagnosticSeverity, reset, state, Uri, workspace } from './fake-vscode.js';
import type { Answer } from './fake-vscode.js';

let root: string;
const subscriptions: { dispose(): void }[] = [];
const doc = (name: string) => join(root, 'tidepool', 'docs', 'project', name);
const read = (name: string) => readFileSync(doc(name), 'utf8');

beforeEach(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'opmap-vsc-')));
  cpSync('examples/tidepool', join(root, 'tidepool'), { recursive: true });
  reset(root);
  await activate({ subscriptions, extensionPath: '/ext' } as never);
});
afterEach(() => {
  subscriptions.splice(0).forEach((s) => s.dispose());
  rmSync(root, { recursive: true, force: true });
});

/** Pick the item whose label starts with this text (or the plain string). */
const pick = (start: string): Answer => ({
  pick: (items) => {
    const found = items.find((i) =>
      typeof i === 'string' ? i === start : String(i.label).startsWith(start),
    );
    if (found === undefined) throw new Error(`nothing starts with ${start}`);
    return found;
  },
});
const type = (text: string): Answer => ({ input: () => text });
/** Leave a prefilled box as it is. */
const keep: Answer = { input: (o) => o.value };

async function run(command: string, ...answers: Answer[]): Promise<void> {
  state.answers.push(...answers);
  await state.commands.get(`openprojectmap.${command}`)?.();
  expect(state.answers, 'every answer was asked for').toHaveLength(0);
}

const problems = (...levels: DiagnosticSeverity[]) =>
  [...state.problems.values()].flat().filter((d) => levels.includes(d.severity));

describe('edit commands (0.7.0-D4)', () => {
  it('shows the change as a diff before writing it, then closes the diff', async () => {
    await run('setStatus', pick('0.2.0-D3'), pick('doing'), {
      pick: (items) => {
        // Asked to confirm: the diff is open and nothing is written yet.
        expect(state.tabs).toHaveLength(1);
        expect(state.diffs[0]?.after).toContain('**Quiet hours** setting | doing |');
        expect(read('ROADMAP.md')).toBe(state.diffs[0]?.before);
        return items[0];
      },
    });
    expect(read('ROADMAP.md')).toBe(state.diffs[0]?.after);
    expect(state.tabs).toHaveLength(0);
    expect(state.errors).toEqual([]);
    expect(state.info.at(-1)).toContain('ROADMAP.md updated');
  });

  it('writes nothing on Cancel or when a question is dismissed', async () => {
    const before = read('ROADMAP.md');
    await run('setStatus', pick('0.2.0-D3'), pick('doing'), pick(CANCEL));
    await run('setStatus', pick('0.2.0-D3'), { pick: () => undefined });
    await run('addDeliverable', pick('v0.2.0'), { input: () => undefined });
    expect(read('ROADMAP.md')).toBe(before);
    expect(state.tabs).toHaveLength(0);
  });

  it('writes nothing when the file changes during the preview', async () => {
    const edited = read('ROADMAP.md') + '\nAn edit made meanwhile.\n';
    await run('addStatusLine', pick('v0.2.0'), type('on track.'), {
      pick: () => {
        writeFileSync(doc('ROADMAP.md'), edited);
        return APPLY;
      },
    });
    expect(read('ROADMAP.md')).toBe(edited);
    expect(state.errors[0]).toContain('changed since the preview');
    expect(state.tabs).toHaveLength(0);
  });

  it('asks to save a doc with unsaved changes first', async () => {
    const before = read('ROADMAP.md');
    (workspace.textDocuments as { uri: Uri; isDirty: boolean }[]).push({
      uri: Uri.file(doc('ROADMAP.md')),
      isDirty: true,
    });
    await run('addStatusLine', pick('v0.2.0'), type('on track.'));
    expect(read('ROADMAP.md')).toBe(before);
    expect(state.diffs).toHaveLength(0);
    expect(state.warnings[0]).toContain('Save docs/project/ROADMAP.md first');
  });

  it('shows why an edit is refused', async () => {
    await run('setStatus', pick('0.2.0-D3'), pick('done'), type('(bad)'));
    expect(state.errors[0]).toContain('reference cannot contain');
  });

  it('adds a deliverable with the next free id', async () => {
    await run('addDeliverable', pick('v0.2.0'), type('Export | share'), pick(APPLY));
    expect(read('ROADMAP.md')).toMatch(/\| 0\.2\.0-D\d+ \| Export \\\| share \| todo \|/);
  });

  // The v0.7.0 exit in the tidepool repo: a whole session close-out, only through commands.
  it('closes out a session with commands only and leaves zero warnings', async () => {
    const { Error: error, Warning: warning } = DiagnosticSeverity;
    expect(problems(error, warning).length).toBeGreaterThan(0); // the example has an overdue decision
    await run('setStatus', pick('0.2.0-D3'), pick('done'), type('#31'), pick(APPLY));
    await run('addDeliverable', pick('v0.3.0'), type('Streak freeze'), pick(APPLY));
    await run(
      'addStatusLine',
      pick('v0.2.0'),
      type('quiet hours shipped to testers.'),
      pick(APPLY),
    );
    await run('recordDecision', pick('D2'), pick('decided'), type('Decided today.'), pick(APPLY));
    await run('updateNow', keep, type('Finish reminder analytics.'), keep, pick(APPLY));
    expect(state.errors).toEqual([]);
    expect(problems(error, warning)).toEqual([]);
  });
});
