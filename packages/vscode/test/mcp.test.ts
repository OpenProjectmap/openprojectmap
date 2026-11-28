import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noticesFor, packagesOf } from '../../../scripts/third-party-notices.mjs';
import { activate } from '../src/extension.js';
import { PROVIDER_ID } from '../src/mcp.js';
import { DEBOUNCE_MS } from '../src/workspace.js';
import { reset, state } from './fake-vscode.js';

let root: string;
const subscriptions: { dispose(): void }[] = [];
const start = () => activate({ subscriptions, extensionPath: '/ext' } as never);
const provider = () => {
  const found = state.mcp.get(PROVIDER_ID);
  if (!found) throw new Error('no provider');
  return found;
};
const add = (name: string) => cpSync('examples/tidepool', join(root, name), { recursive: true });

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'opmap-vsc-')));
  reset(root);
  add('tidepool');
});
afterEach(() => {
  subscriptions.splice(0).forEach((s) => s.dispose());
  rmSync(root, { recursive: true, force: true });
  vi.useRealTimers();
});

describe('agent bridge (0.7.0-D5)', () => {
  it('uses the id the manifest declares', () => {
    const manifest = JSON.parse(readFileSync('packages/vscode/manifest.json', 'utf8'));
    expect(manifest.contributes.mcpServerDefinitionProviders[0].id).toBe(PROVIDER_ID);
  });

  it('offers the bundled server, run with the editor and given the project', async () => {
    await start();
    const [server, ...more] = provider().provideMcpServerDefinitions();
    expect(more).toEqual([]);
    expect(server?.label).toBe('OpenProjectMap');
    expect(server?.command).toBe(process.execPath);
    expect(server?.args).toEqual([
      join('/ext', 'dist', 'mcp.cjs'),
      '--cwd',
      join(root, 'tidepool'),
      '--config',
      join(root, 'tidepool', 'opmap.config.json'),
    ]);
    expect(server?.env).toEqual({ ELECTRON_RUN_AS_NODE: '1' });
    expect(server?.cwd?.fsPath).toBe(join(root, 'tidepool'));
  });

  it('follows the settings and tells the editor only when the servers change', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await start();
    let told = 0;
    provider().onDidChangeMcpServerDefinitions(() => told++);
    const settle = async () => {
      state.saved.fire({
        uri: { fsPath: join(root, 'tidepool', 'docs', 'project', 'ROADMAP.md') } as never,
      });
      await vi.advanceTimersByTimeAsync(DEBOUNCE_MS + 1);
    };
    await settle();
    expect(told).toBe(0);
    add('second');
    await settle();
    expect(told).toBe(1);
    expect(
      provider()
        .provideMcpServerDefinitions()
        .map((s) => s.label),
    ).toEqual(['OpenProjectMap (second)', 'OpenProjectMap (tidepool)']);
    const change = () =>
      state.configured.fire({ affectsConfiguration: (s) => s === 'openprojectmap.mcp' });
    state.settings.set('openprojectmap.mcp.readOnly', true);
    change();
    expect(told).toBe(2);
    expect(provider().provideMcpServerDefinitions()[0]?.args.at(-1)).toBe('--read-only');
    state.settings.set('openprojectmap.mcp.enabled', false);
    change();
    expect(told).toBe(3);
    expect(provider().provideMcpServerDefinitions()).toEqual([]);
  });

  it('offers no server in an untrusted workspace', async () => {
    state.trusted = false;
    await start();
    expect(provider().provideMcpServerDefinitions()).toEqual([]);
  });
});

describe('licence notices of the bundle', () => {
  it('finds each package once, scoped or not, in a pnpm layout', () => {
    expect(
      packagesOf([
        'src/a.ts',
        'node_modules/.pnpm/zod@4/node_modules/zod/index.js',
        'node_modules/.pnpm/zod@4/node_modules/zod/v4/core.js',
        'node_modules/.pnpm/x/node_modules/@scope/pkg/dist/i.js',
      ]),
    ).toEqual([
      'node_modules/.pnpm/zod@4/node_modules/zod',
      'node_modules/.pnpm/x/node_modules/@scope/pkg',
    ]);
  });

  it('has nothing to add for a bundle of our own code', () => {
    expect(noticesFor(['src/a.ts'])).not.toContain('=====');
  });
});
