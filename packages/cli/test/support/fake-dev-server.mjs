// A project's own dev server, with a child like the ones real ones have.
//   node fake-dev-server.mjs [stubborn] [fails]
// stubborn: ignores requests to end. fails: ends with an error instead of listening. The process ids and the
// environment go into files in the folder above, so that the project folder stays as it is.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';

const words = process.argv.slice(2);
if (words.includes('stubborn')) for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => undefined);

const child = spawn(process.execPath, ['-e', 'setInterval(() => undefined, 1000)'], { stdio: 'inherit' });
writeFileSync('../server.pid', String(process.pid));
writeFileSync('../server-child.pid', String(child.pid));
writeFileSync('../server-environment.json', JSON.stringify(process.env));

if (words.includes('fails')) {
	console.error('SyntaxError in your code');
	process.exit(2);
}
createServer((_, response) => response.end('ok')).listen(Number(process.env.PORT), () => console.log('server is ready'));
