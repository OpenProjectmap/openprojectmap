// Runs the packaged extension in a real desktop VS Code (spec 06 §7.7). It downloads VS Code, so it
// is for CI (.github/workflows/vscode.yml): `pnpm package:vscode && pnpm test:vscode`.
// VSCODE_TEST_VERSION picks the version (`stable` by default, or the manifest's minimum).
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runTests } from '@vscode/test-electron';

const work = mkdtempSync(join(tmpdir(), 'opmap-e2e-'));
const project = join(work, 'tidepool');
cpSync('examples/tidepool', project, { recursive: true });
try {
  await runTests({
    version: process.env.VSCODE_TEST_VERSION || 'stable',
    // The folder the .vsix is packed from, so this runs what ships.
    extensionDevelopmentPath: resolve('packages/vscode/dist/extension'),
    extensionTestsPath: resolve('packages/vscode/e2e/suite.cjs'),
    launchArgs: [
      project,
      '--disable-extensions',
      '--disable-workspace-trust',
      // A short path: macOS limits the length of the editor's socket path.
      `--user-data-dir=${join(work, 'u')}`,
    ],
  });
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
