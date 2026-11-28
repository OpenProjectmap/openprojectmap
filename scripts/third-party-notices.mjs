// The licences of the third-party code a bundle contains, from esbuild's list of its inputs.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** Licences that may ship inside an AGPL-3.0-only package, with their notice. */
const ALLOWED = new Set(['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '0BSD']);

/** The package folders behind the bundle inputs (`…/node_modules/<name>/…`). */
export function packagesOf(inputs) {
  const folders = new Set();
  for (const input of inputs) {
    const m = /^(.*node_modules\/(?:@[^/]+\/[^/]+|[^@/][^/]*))\//.exec(input);
    if (m) folders.add(m[1]);
  }
  return [...folders];
}

export function noticesFor(inputs) {
  const found = new Map();
  for (const folder of packagesOf(inputs)) {
    const pkg = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
    if (!ALLOWED.has(pkg.license))
      throw new Error(`${pkg.name}@${pkg.version}: licence "${pkg.license}" is not on the list`);
    const files = readdirSync(folder).filter((f) => /^(licen[cs]e|notice|copying)/i.test(f));
    const text = files
      .sort()
      .map((f) => (existsSync(join(folder, f)) ? readFileSync(join(folder, f), 'utf8').trim() : ''))
      .join('\n\n');
    const author = typeof pkg.author === 'string' ? pkg.author : (pkg.author?.name ?? '');
    found.set(
      `${pkg.name}@${pkg.version}`,
      text || `${pkg.license} licence.${author ? ` Copyright ${author}.` : ''}`,
    );
  }
  const sections = [...found.keys()]
    .sort()
    .map((id) => `${'='.repeat(72)}\n${id}\n${'='.repeat(72)}\n\n${found.get(id)}\n`);
  return `This extension includes code from these packages, under their own licences.\n\n${sections.join('\n')}`;
}
