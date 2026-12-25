// A program three processes deep, like `npm run dev`. Each process writes its id into the folder.
//   node fake-tree.mjs <folder> <name> [stubborn] [leaves] [depth]
// stubborn: ignores requests to end. leaves: the first process ends by itself, with exit code 3, and the others stay.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [folder, name, ...rest] = process.argv.slice(2);
const depth = Number(rest.find((word) => /^\d$/.test(word)) ?? 1);
const has = (word) => rest.includes(word);

if (has('stubborn')) for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => undefined);
if (depth < 3) {
	const words = rest.filter((word) => !/^\d$/.test(word));
	spawn(process.execPath, [fileURLToPath(import.meta.url), folder, name, ...words, String(depth + 1)], {
		stdio: 'inherit',
	});
} else if (has('leaves')) {
	writeFileSync(join(folder, `${name}-ready`), '');
}

writeFileSync(join(folder, `${name}-${depth}.pid`), String(process.pid));
console.log(`${name} ${depth} runs`);

setInterval(() => undefined, 1_000);
if (depth === 1 && has('leaves')) setTimeout(() => process.exit(3), 1_500);
