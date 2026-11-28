import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const json = (p: string) => JSON.parse(readFileSync(p, 'utf8')) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const root = json('package.json');
const pkg = json('packages/vscode/package.json');
const manifest = json('packages/vscode/manifest.json');

describe('the VS Code extension package (0.7.0-D1)', () => {
  it('has the store names of D25 and the licence of the CLI', () => {
    expect(`${manifest.publisher}.${manifest.name}`).toBe('openprojectmap.openprojectmap');
    expect(manifest.displayName).toBe('OpenProjectMap');
    expect(manifest.license).toBe(root.license);
  });

  it('shares the version of the CLI (D26) and is never published to npm', () => {
    expect(pkg.version).toBe(root.version);
    expect(pkg.private).toBe(true);
    expect(manifest.version).toBeUndefined(); // the build writes it
  });

  it('activates only for a workspace with a config, and needs the first VS Code with MCP', () => {
    expect(manifest.activationEvents).toEqual(['workspaceContains:**/opmap.config.json']);
    expect(manifest.engines.vscode).toBe('^1.101.0');
    expect(pkg.devDependencies['@types/vscode']).toBe('1.101.0');
    expect(manifest.capabilities.untrustedWorkspaces.supported).toBe('limited');
  });

  it('contacts no one: the source has no network module or fetch call', async () => {
    const { readdirSync } = await import('node:fs');
    for (const file of readdirSync('packages/vscode/src')) {
      const source = readFileSync(`packages/vscode/src/${file}`, 'utf8');
      expect(source, file).not.toMatch(/node:(https?|net|dgram|tls|dns)|\bfetch\(|XMLHttpRequest/);
    }
  });
});
