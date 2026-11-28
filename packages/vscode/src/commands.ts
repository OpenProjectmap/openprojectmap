// The five edit commands (spec 06 §7.5). Each asks for its values, then hands the change to
// reviewAndApply, which uses the same operations as the CLI and the MCP server.
import * as vscode from 'vscode';
import {
  buildData,
  opAddDeliverable,
  opDecide,
  opLog,
  opSetStatus,
  opUpdateNow,
} from 'openprojectmap';
import type { ProjectData, Status, UpdateNowInput } from 'openprojectmap';
import type { Project } from './projects.js';
import { reviewAndApply } from './review.js';
import type { Change, Previews } from './review.js';
import type { Workspace } from './workspace.js';

const STATUSES: readonly Status[] = ['todo', 'doing', 'review', 'blocked', 'done', 'parked'];

type Choice<T> = vscode.QuickPickItem & { value: T };

async function choose<T>(items: Choice<T>[], placeHolder: string): Promise<T | undefined> {
  const picked = await vscode.window.showQuickPick(items, {
    placeHolder,
    ignoreFocusOut: true,
    matchOnDescription: true,
    matchOnDetail: true,
  });
  return picked?.value;
}

/** One line of text; undefined when cancelled. With `required`, an empty answer is not accepted. */
function ask(prompt: string, options: { value?: string; required?: boolean } = {}) {
  return vscode.window.showInputBox({
    prompt,
    value: options.value ?? '',
    ignoreFocusOut: true,
    validateInput: (v) =>
      options.required === true && v.trim() === '' ? 'This cannot be empty' : undefined,
  });
}

/** Roadmap versions and track blocks, the current version first and shipped ones last. */
function blocks(data: ProjectData) {
  const all = [
    ...data.versions.map((v) => ({ ...v, track: '' })),
    ...data.tracks.flatMap((t) => t.versions.map((v) => ({ ...v, track: t.title }))),
  ];
  const rank = (v: (typeof all)[number]): number =>
    v.id === data.derived.currentVersionId ? 0 : v.state === 'shipped' ? 2 : 1;
  return all.sort((a, b) => rank(a) - rank(b));
}

const blockChoice = (v: ReturnType<typeof blocks>[number]): Choice<string> => ({
  label: `${v.id} ${v.title}`,
  description: [v.track, v.state].filter(Boolean).join(' · '),
  value: v.id,
});

async function setStatus(data: ProjectData): Promise<Change | undefined> {
  const row = await choose(
    blocks(data).flatMap((v) =>
      v.deliverables.map((d) => ({
        label: `${d.id} ${d.title}`,
        description: d.status,
        value: d,
      })),
    ),
    'Which deliverable?',
  );
  if (!row) return undefined;
  const status = await choose(
    STATUSES.map((s) => ({
      label: s,
      value: s,
      ...(s === row.status ? { description: 'now' } : {}),
    })),
    `New status of ${row.id}`,
  );
  if (!status) return undefined;
  let ref: string | undefined;
  if (status === 'done') {
    const typed = await ask('Reference for the work: #14, a commit or a URL (may be empty)', {
      value: row.ref ?? '',
    });
    if (typed === undefined) return undefined;
    ref = typed.trim() === '' ? undefined : typed.trim();
  }
  return {
    summary: `${row.id} → ${status}`,
    run: (ctx) => opSetStatus(ctx, { id: row.id, status, ref }),
  };
}

async function addDeliverable(data: ProjectData): Promise<Change | undefined> {
  const versions = blocks(data).filter((v) => v.track === '');
  const version = await choose(versions.map(blockChoice), 'Add a deliverable to which version?');
  if (!version) return undefined;
  const title = await ask(`The new deliverable of ${version}`, { required: true });
  if (title === undefined) return undefined;
  return {
    summary: `add a deliverable to ${version}`,
    run: (ctx) => opAddDeliverable(ctx, { version, title: title.trim() }).result,
  };
}

async function addStatusLine(data: ProjectData): Promise<Change | undefined> {
  const version = await choose(
    blocks(data).map(blockChoice),
    'Add a status line to which version?',
  );
  if (!version) return undefined;
  const text = await ask(`Today's status line for ${version}`, { required: true });
  if (text === undefined) return undefined;
  return {
    summary: `status line for ${version}`,
    run: (ctx) => opLog(ctx, { version, text: text.trim() }),
  };
}

async function recordDecision(data: ProjectData): Promise<Change | undefined> {
  const ordered = [...data.decisions].sort(
    (a, b) => Number(a.status !== 'open') - Number(b.status !== 'open'),
  );
  const decision = await choose(
    ordered.map((d) => ({
      label: `${d.id} ${d.question}`,
      description: d.overdue ? 'open, overdue' : d.status,
      detail: d.default ? `Default: ${d.default}` : '',
      value: d,
    })),
    'Record which decision?',
  );
  if (!decision) return undefined;
  const status = await choose(
    [
      { label: 'decided', description: 'someone decided', value: false },
      { label: 'defaulted', description: 'the default applies', value: true },
    ],
    `How was ${decision.id} settled?`,
  );
  if (status === undefined) return undefined;
  const outcome = await ask(`Outcome of ${decision.id}: what was decided, and when`, {
    required: true,
  });
  if (outcome === undefined) return undefined;
  return {
    summary: `${decision.id} ${status ? 'defaulted' : 'decided'}`,
    run: (ctx) => opDecide(ctx, { id: decision.id, outcome: outcome.trim(), defaulted: status }),
  };
}

async function updateNow(data: ProjectData): Promise<Change | undefined> {
  const fields = [
    ['current', 'Current version', data.now?.currentVersion],
    ['next', 'Next step', data.now?.nextStep],
    ['why', 'Why', data.now?.why],
  ] as const;
  const input: UpdateNowInput = {};
  for (const [key, label, now] of fields) {
    const typed = await ask(`${label} (leave as it is to keep it)`, { value: now ?? '' });
    if (typed === undefined) return undefined;
    const value = typed.trim();
    if (value !== '' && value !== (now ?? '')) input[key] = value;
  }
  return { summary: 'update the Now block', run: (ctx) => opUpdateNow(ctx, input).result };
}

export const EDIT_COMMANDS = {
  'openprojectmap.setStatus': setStatus,
  'openprojectmap.addDeliverable': addDeliverable,
  'openprojectmap.addStatusLine': addStatusLine,
  'openprojectmap.recordDecision': recordDecision,
  'openprojectmap.updateNow': updateNow,
} as const;

export function registerCommands(workspace: Workspace, previews: Previews): vscode.Disposable {
  return vscode.Disposable.from(
    ...Object.entries(EDIT_COMMANDS).map(([id, prepare]) =>
      vscode.commands.registerCommand(id, async () => {
        const project: Project | undefined = await workspace.pick('Which project?');
        if (!project) return;
        try {
          const { data } = buildData({
            cwd: project.dir,
            configPath: project.configPath,
            tz: 'local',
            git: false,
          });
          const change = await prepare(data);
          if (change) await reviewAndApply(workspace, previews, project, change);
        } catch (e) {
          void vscode.window.showErrorMessage(
            `OpenProjectMap: ${e instanceof Error ? e.message : String(e)}`,
          );
        }
      }),
    ),
  );
}
