// Builds and packs every package into a folder: node scripts/pack.mjs <output-folder>
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [folder] = process.argv.slice(2);
if (!folder) throw new Error('usage: node scripts/pack.mjs <output-folder>');

const output = resolve(folder);
mkdirSync(output, { recursive: true });

// Each package's prepack script builds it.
execFileSync('npm', ['pack', '--silent', '--workspaces', '--pack-destination', output], {
	cwd: fileURLToPath(new URL('..', import.meta.url)),
	stdio: ['ignore', 'ignore', 'inherit'],
	// npm is a script on Windows, which only a shell can start.
	shell: process.platform === 'win32',
});
