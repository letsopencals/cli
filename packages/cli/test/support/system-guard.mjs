// Loaded into the CLI's process before the CLI. It stands between the tests and the real system: the keychain and the
// browser are replaced, and starting any other program fails.
import childProcess from 'node:child_process';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs, { appendFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { TEST_FOLDER, TEST_KEYCHAIN, TEST_BROWSER, TEST_PLATFORM, TEST_TERMINAL, TEST_FAST_TIMERS, TEST_CLOUDFLARED_HASH } =
	process.env;
const FAKE_KEYCHAIN = fileURLToPath(new URL('./fake-keychain.mjs', import.meta.url));
const FAKE_CLOUDFLARED = fileURLToPath(new URL('./fake-cloudflared.mjs', import.meta.url));
/** What a test puts where the CLI keeps cloudflared. */
const CLOUDFLARED_CONTENT = 'a cloudflared for tests';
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

	// The project's own dev command, which each test writes itself.
	if (options.shell) return spawn(program, args, { ...options, env });
	if (name.includes('cloudflared') && program.startsWith(TEST_FOLDER)) {
		return spawn(process.execPath, [FAKE_CLOUDFLARED, ...args], { ...options, env });
	}

	throw new Error(`The tests don't allow the CLI to start ${program}`);
}

const { existsSync } = fs;
const isInstalled = { 'secret-tool': TEST_KEYCHAIN !== 'missing', 'xdg-open': TEST_BROWSER !== 'missing' };
fs.existsSync = (path) => {
	const name = basename(String(path));
	return name in isInstalled ? isInstalled[name] && dirname(String(path)) === '/usr/bin' : existsSync(path);
};

if (TEST_CLOUDFLARED_HASH) {
	const { createHash } = crypto;
	const fakeHash = createHash('sha256').update(CLOUDFLARED_CONTENT).digest('hex');
	// Only for that one content. Any other file still has its own hash, and is refused.
	crypto.createHash = (...of) => {
		const hash = createHash(...of);
		const digest = hash.digest.bind(hash);
		hash.digest = (...as) => {
			const result = digest(...as);
			return result === fakeHash ? TEST_CLOUDFLARED_HASH : result;
		};
		return hash;
	};
}

dns.Resolver = class {
	setServers() {}
	resolveNs = async () => ['ns.example.com'];
	resolve4 = async () => ['192.0.2.1'];
};

const { fetch } = globalThis;
globalThis.fetch = async (address, options) => {
	if (new URL(address).hostname !== '127.0.0.1') throw new TypeError('fetch failed', { cause: new Error('no network in tests') });
	return fetch(address, options);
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
