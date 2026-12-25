// Loaded into the CLI's process before the CLI. It stands between the tests and the real system: the keychain and the
// browser are replaced, and starting any other program fails.
import childProcess from 'node:child_process';
import fs, { appendFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { TEST_FOLDER, TEST_KEYCHAIN, TEST_BROWSER, TEST_PLATFORM, TEST_TERMINAL, TEST_FAST_TIMERS } = process.env;
const FAKE_KEYCHAIN = fileURLToPath(new URL('./fake-keychain.mjs', import.meta.url));
const KEYCHAIN_PROGRAMS = ['security', 'secret-tool'];
const BROWSER_PROGRAMS = ['open', 'xdg-open', 'rundll32.exe'];
const FAST_TIMER_FACTOR = 1000;

const { spawn } = childProcess;

childProcess.spawn = (program, args, options) => {
	try {
		return spawnInstead(program, args, options);
	} finally {
		// Only now: a test that sees the program here may interrupt it, and the interrupt has to find it running.
		appendFileSync(join(TEST_FOLDER, 'programs.jsonl'), `${JSON.stringify({ program, args, env: options.env })}\n`);
	}
};

function spawnInstead(program, args, options) {
	const { NODE_OPTIONS: _guard, ...env } = options.env;
	const name = basename(program);

	if (KEYCHAIN_PROGRAMS.includes(name)) {
		if (TEST_KEYCHAIN === 'missing') return spawn(join(TEST_FOLDER, 'no-such-program'), args, options);
		return spawn(process.execPath, [FAKE_KEYCHAIN, name, ...args], { ...options, env });
	}
	if (BROWSER_PROGRAMS.includes(name)) {
		return spawn(process.execPath, ['-e', `process.exit(${TEST_BROWSER === 'fails' ? 1 : 0})`], {
			...options,
			env,
		});
	}

	throw new Error(`The tests don't allow the CLI to start ${program}`);
}

const { existsSync } = fs;
const isInstalled = { 'secret-tool': TEST_KEYCHAIN !== 'missing', 'xdg-open': TEST_BROWSER !== 'missing' };
fs.existsSync = (path) => {
	const name = basename(String(path));
	return name in isInstalled ? isInstalled[name] && dirname(String(path)) === '/usr/bin' : existsSync(path);
};
syncBuiltinESMExports();

if (TEST_PLATFORM) Object.defineProperty(process, 'platform', { value: TEST_PLATFORM });

if (TEST_TERMINAL) {
	for (const stream of [process.stdin, process.stderr]) Object.defineProperty(stream, 'isTTY', { value: true });
}

if (TEST_FAST_TIMERS) {
	const { setTimeout } = globalThis;
	const timeoutSignal = AbortSignal.timeout.bind(AbortSignal);
	globalThis.setTimeout = (callback, delay, ...args) => setTimeout(callback, delay / FAST_TIMER_FACTOR, ...args);
	AbortSignal.timeout = (delay) => timeoutSignal(delay / FAST_TIMER_FACTOR);
}
