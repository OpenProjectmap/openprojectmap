import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { boot } from '../../../src/render/client/main.js';
import { activate } from '../src/extension.js';
import { mapPage } from '../src/page.js';
import { DEBOUNCE_MS } from '../src/workspace.js';
import { reset, state } from './fake-vscode.js';

let root: string;
const subscriptions: { dispose(): void }[] = [];
const dir = () => join(root, 'tidepool');
const roadmap = () => join(dir(), 'docs', 'project', 'ROADMAP.md');
const project = () => ({ dir: dir(), configPath: join(dir(), 'opmap.config.json') });

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'opmap-vsc-')));
  cpSync('examples/tidepool', dir(), { recursive: true });
  reset(root);
});
afterEach(() => {
  subscriptions.splice(0).forEach((s) => s.dispose());
  rmSync(root, { recursive: true, force: true });
  vi.useRealTimers();
});

const openMap = async () => {
  await activate({ subscriptions, extensionPath: '/ext' } as never);
  await state.commands.get('openprojectmap.openMap')?.();
};
const saveAndSettle = async (text: string) => {
  writeFileSync(roadmap(), text);
  state.saved.fire({ uri: { fsPath: roadmap() } as never });
  await vi.advanceTimersByTimeAsync(DEBOUNCE_MS + 1);
};

describe('map panel (0.7.0-D2)', () => {
  it('keeps the CSP of the built page and adds no source to it', () => {
    const { html } = mapPage(project(), { git: false });
    const meta = new JSDOM(html).window.document.querySelector(
      'meta[http-equiv=Content-Security-Policy]',
    );
    const csp = meta?.getAttribute('content') ?? '';
    expect(csp).toMatch(
      /^default-src 'none'; script-src 'sha256-[^;]+; style-src 'sha256-[^;]+; img-src data:; base-uri 'none'; form-action 'none'$/,
    );
    expect(html).toContain('<meta name="opmap-embedded" content="1">');
    expect(html).not.toContain('vscode-resource');
  });

  it('opens one panel per project with no access to the disk, and reveals it the next time', async () => {
    await openMap();
    await state.commands.get('openprojectmap.openMap')?.();
    expect(state.panels).toHaveLength(1);
    const [panel] = state.panels;
    expect(panel?.options).toEqual({ enableScripts: true, localResourceRoots: [] });
    expect(panel?.title).toBe('Tidepool: map');
    expect(panel?.revealed).toBe(1);
    panel?.dispose();
    await state.commands.get('openprojectmap.openMap')?.();
    expect(state.panels).toHaveLength(2);
  });

  it('rebuilds on save, and only when something changed', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await openMap();
    const [panel] = state.panels;
    const original = readFileSync(roadmap(), 'utf8');
    await saveAndSettle(original);
    expect(panel?.writes).toBe(1);
    await saveAndSettle(original.replace('**Quiet hours** setting', '**Silent hours** setting'));
    expect(panel?.writes).toBe(2);
    expect(panel?.webview.html).toContain('Silent hours');
  });

  it('keeps the last good map when a rebuild fails, and says so once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await openMap();
    const [panel] = state.panels;
    const good = panel?.webview.html;
    writeFileSync(project().configPath, '{ nope');
    for (let i = 0; i < 2; i++) {
      state.saved.fire({ uri: { fsPath: roadmap() } as never });
      state.watchers[0]?.change.fire(undefined as never);
      await vi.advanceTimersByTimeAsync(DEBOUNCE_MS + 1);
    }
    expect(panel?.webview.html).toBe(good);
    expect(state.warnings).toHaveLength(1);
    expect(state.warnings[0]).toContain('last good map');
  });

  it('returns the reader to the same view after the page is replaced, and follows its own links', () => {
    const { html } = mapPage(project(), { git: false });
    const store = new Map<string, string>();
    const load = () => {
      const dom = new JSDOM(html.replace(/<script>[\s\S]*<\/script>/, ''), {
        url: 'https://panel.invalid/index.html',
      });
      Object.defineProperty(dom.window, 'sessionStorage', {
        value: {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => store.set(k, v),
        },
      });
      for (const name of ['window', 'document', 'Node', 'HTMLElement'] as const)
        vi.stubGlobal(name, name === 'window' ? dom.window : dom.window[name]);
      return dom;
    };
    const first = load();
    first.window.history.replaceState(null, '', '#/decisions');
    boot(first.window.document)();
    expect([...store.values()]).toEqual(['#/decisions']);
    const second = load();
    const stop = boot(second.window.document);
    expect(second.window.location.hash).toBe('#/decisions');
    expect(second.window.document.querySelector('[role="tab"][aria-selected="true"]')?.id).toBe(
      'tab-decisions',
    );
    // The host listens for clicks on the window: an in-page link must not reach it.
    let reachedHost = 0;
    second.window.addEventListener('click', () => reachedHost++);
    second.window.location.hash = '#/overview';
    second.window.dispatchEvent(new second.window.HashChangeEvent('hashchange'));
    const link = second.window.document.querySelector('#main a[href^="#/versions/"]');
    expect(link).not.toBeNull();
    link?.dispatchEvent(new second.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(second.window.location.hash).toBe(link?.getAttribute('href'));
    expect(reachedHost).toBe(0);
    stop();
    vi.unstubAllGlobals();
  });
});
