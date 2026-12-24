// Answers like macOS `security` and Linux `secret-tool`, for the few calls the CLI makes. Keeps logins in a test file.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { TEST_FOLDER, TEST_KEYCHAIN } = process.env;
const STORE = join(TEST_FOLDER, 'keychain.json');
const [program, ...args] = process.argv.slice(2);

const items = existsSync(STORE) ? JSON.parse(readFileSync(STORE, 'utf8')) : {};
const save = () => writeFileSync(STORE, JSON.stringify(items));
const after = (name) => args[args.indexOf(name) + 1];

function end(exitCode, errorText = '') {
	process.stderr.write(errorText);
	process.exitCode = exitCode;
}

function security() {
	const origin = after('-a');

	if (args[0] === '-i') {
		const command = readFileSync(0, 'utf8');
		const match = /^add-generic-password -U -s "opencals-cli" -a "([^"]+)" -l "Opencals CLI" -w "([^"]+)"\n$/.exec(
			command,
		);
		if (!match) return end(1, 'unknown command');
		if (TEST_KEYCHAIN === 'forgets') return end(0);
		items[match[1]] = match[2];
		return save();
	}
	if (!(origin in items)) return end(44, 'The specified item could not be found in the keychain.');
	if (args[0] === 'find-generic-password') return void process.stdout.write(`${items[origin]}\n`);
	if (args[0] === 'delete-generic-password') {
		delete items[origin];
		return save();
	}
	end(2, 'usage');
}

function secretTool() {
	const origin = after('server');

	if (args[0] === 'store') {
		const secret = readFileSync(0, 'utf8');
		if (TEST_KEYCHAIN === 'forgets') return end(0);
		items[origin] = secret;
		return save();
	}
	if (args[0] === 'search') {
		if (!(origin in items)) return end(0);
		const secret = TEST_KEYCHAIN === 'stays locked' ? '' : `secret = ${items[origin]}\n`;
		process.stdout.write(`[/1]\nlabel = Opencals CLI\n${secret}created = 2030-01-01 00:00:00\n`);
		return end(0, `attribute.server = ${origin}\n`);
	}
	if (!(origin in items) || TEST_KEYCHAIN === 'stays locked') return end(1);
	if (args[0] === 'lookup') return void process.stdout.write(items[origin]);
	if (args[0] === 'clear') {
		delete items[origin];
		return save();
	}
	end(2, 'usage');
}

const isSaving = ['-i', 'store'].includes(args[0]);

if (TEST_KEYCHAIN === 'hangs' || (TEST_KEYCHAIN === 'asks when saving' && isSaving)) setInterval(() => undefined, 1000);
else if (TEST_KEYCHAIN === 'fails') end(36, 'User interaction is not allowed.');
else if (program === 'security') security();
else secretTool();
