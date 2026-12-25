import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';
import type { FakeOpencals } from './fake-opencals';

/** The command under test: the built one, or an installed one that `check:tarballs` names. */
const ENTRY = process.env.OPENCALS_CLI_ENTRY ?? fileURLToPath(new URL('../../dist/opencals.js', import.meta.url));
/** What `npm create @opencals/app` runs. */
const CREATE_APP_ENTRY =
	process.env.OPENCALS_CREATE_APP_ENTRY ??
	fileURLToPath(new URL('../../../create-app/bin/create-app.js', import.meta.url));
const NODE = process.env.OPENCALS_CLI_NODE ?? process.execPath;
const GUARD = new URL('./system-guard.mjs', import.meta.url).href;
const IN_TERMINAL = 'import os, pty, sys; sys.exit(os.waitstatus_to_exitcode(pty.spawn(sys.argv[1:])))';
/** A terminal of a fixed size. It keeps running after Ctrl+C, and then tells how the CLI left it. */
const IN_SHELL = `trap : INT; stty cols "$1" rows "$2"; shift 2; sh -c 'echo $$ > "$TEST_FOLDER/cli.pid"; exec "$@"' sh "$@"; code=$?; stty -a > "$TEST_FOLDER/terminal-after.txt"; exit $code`;
const WAIT_MS = 10_000;

export type KeychainBehavior =
	'works' | 'missing' | 'fails' | 'forgets' | 'hangs' | 'asks when saving' | 'stays locked';

export interface RunOptions {
	keychain?: KeychainBehavior;
	browser?: 'works' | 'fails' | 'missing';
	platform?: NodeJS.Platform;
	hasTerminal?: boolean;
	/** Runs in a pseudo-terminal, through Python: everything it shows is then in `stdout`. */
	hasRealTerminal?: boolean;
	/** The same, in one that can show everything, this wide. */
	richColumns?: number;
	/** And this high. */
	richRows?: number;
	hasFastTimers?: boolean;
	program?: 'opencals' | 'create-app';
	/** Default: the project folder. */
	folder?: string;
	environment?: Record<string, string>;
}

interface StartedProgram {
	program: string;
	args: string[];
	env: Record<string, string>;
}

/** A computer of its own for one test: an empty home, an empty keychain and a project folder. */
export class TestComputer {
	readonly folder = realpathSync(mkdtempSync(join(tmpdir(), 'opencals-cli-')));
	readonly home = join(this.folder, 'home');
	readonly project = join(this.folder, 'project');

	constructor(private readonly opencals: FakeOpencals) {
		mkdirSync(this.home);
		mkdirSync(this.project);
	}

	remove(): void {
		rmSync(this.folder, { recursive: true, force: true });
	}

	start(args: string[], options: RunOptions = {}): CliRun {
		const { keychain = 'works', browser = 'works', platform, hasTerminal = true, hasFastTimers = false } = options;
		const command = [NODE, options.program === 'create-app' ? CREATE_APP_ENTRY : ENTRY, ...args];
		const { richColumns, richRows = 40 } = options;
		const isInTerminal = options.hasRealTerminal || richColumns !== undefined;
		const inShell = richColumns === undefined ? [] : ['sh', '-c', IN_SHELL, 'sh', String(richColumns), String(richRows)];
		const [program = '', ...programArgs] = isInTerminal ? ['python3', '-c', IN_TERMINAL, ...inShell, ...command] : command;
		const child = spawn(program, programArgs, {
			cwd: options.folder ?? this.project,
			// A process group of its own, as in a terminal: Ctrl+C reaches the programs the CLI started too.
			detached: process.platform !== 'win32',
			env: {
				PATH: process.env.PATH,
				SystemRoot: process.env.SystemRoot,
				HOME: this.home,
				USERPROFILE: this.home,
				LOCALAPPDATA: join(this.home, 'AppData', 'Local'),
				DISPLAY: ':0',
				TERM: richColumns === undefined ? 'dumb' : 'xterm-256color',
				NODE_OPTIONS: `--import=${GUARD}`,
				TEST_FOLDER: this.folder,
				TEST_KEYCHAIN: keychain,
				TEST_BROWSER: browser,
				...(platform && { TEST_PLATFORM: platform }),
				...(hasTerminal && !isInTerminal && { TEST_TERMINAL: '1' }),
				...(hasFastTimers && { TEST_FAST_TIMERS: '1' }),
				OPENCALS_SERVER: this.opencals.origin,
				OPENCALS_DASHBOARD: 'https://dashboard.example.com',
				...options.environment,
			},
		});

		return new CliRun(child, () => this.assertNoSecretLeft());
	}

	/** Runs to the end, with nobody at the keyboard. */
	async run(args: string[], options: RunOptions = {}): Promise<CliRun> {
		const run = this.start(args, options);
		run.endInput();
		await run.exitCode;

		return run;
	}

	/** Signs in from start to end. */
	async signIn(options: RunOptions = {}, args: string[] = []): Promise<CliRun> {
		const run = this.start(['login', ...args], options);
		await approveInBrowser(run, this.opencals);
		await run.exitCode;

		return run;
	}

	write(name: string, text: string): void {
		writeFileSync(join(this.project, name), text);
	}

	read(name: string): string {
		return readFileSync(join(this.project, name), 'utf8');
	}

	/** Every file and folder in the project folder. */
	get files(): string[] {
		return readdirSync(this.project, { recursive: true }).map(String).sort();
	}

	/** The programs the CLI asked the system to start. */
	get startedPrograms(): StartedProgram[] {
		const log = join(this.folder, 'programs.jsonl');
		if (!existsSync(log)) return [];

		return readFileSync(log, 'utf8')
			.trim()
			.split('\n')
			.map((line) => JSON.parse(line) as StartedProgram);
	}

	get keychainItems(): Record<string, string> {
		const store = join(this.folder, 'keychain.json');

		return existsSync(store) ? (JSON.parse(readFileSync(store, 'utf8')) as Record<string, string>) : {};
	}

	/** Runs after every command of every test. */
	private assertNoSecretLeft(): string {
		const started = JSON.stringify(this.startedPrograms);
		for (const secret of this.opencals.secrets)
			expect(started.includes(secret), 'a secret in an argument').toBe(false);

		return [...this.opencals.secrets].join('\n');
	}
}

export class CliRun {
	stdout = '';
	stderr = '';
	readonly exitCode: Promise<number | null>;

	constructor(
		private readonly child: ChildProcess,
		collectSecrets: () => string,
	) {
		child.stdout?.setEncoding('utf8').on('data', (text: string) => (this.stdout += text));
		child.stderr?.setEncoding('utf8').on('data', (text: string) => (this.stderr += text));
		this.exitCode = once(child, 'close').then(([exitCode]) => {
			const printed = this.stdout + this.stderr;
			for (const secret of collectSecrets().split('\n').filter(Boolean)) {
				expect(printed.includes(secret), 'a secret in the output').toBe(false);
			}

			return exitCode as number | null;
		});
	}

	/** Stdout as the one JSON document it must be. */
	get json(): Record<string, unknown> {
		return JSON.parse(this.stdout) as Record<string, unknown>;
	}

	type(line: string): void {
		this.child.stdin?.write(`${line}\n`);
	}

	/** Keys, for a run in a real terminal. */
	press(keys: string): void {
		this.child.stdin?.write(keys);
	}

	/** Ctrl+C, for a run in a real terminal. */
	pressCtrlC(): void {
		this.child.stdin?.write('\x03');
	}

	endInput(): void {
		this.child.stdin?.end();
	}

	/** To the whole process group, as a terminal does. */
	interrupt(signal: NodeJS.Signals = 'SIGINT'): void {
		process.kill(-(this.child.pid ?? 0), signal);
	}

	async waitFor(pattern: RegExp): Promise<RegExpExecArray> {
		const giveUpAt = Date.now() + WAIT_MS;
		while (Date.now() < giveUpAt) {
			const match = pattern.exec(this.stderr) ?? pattern.exec(this.stdout);
			if (match) return match;
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		throw new Error(`Waited for ${pattern}, got:\n${this.stdout}${this.stderr}`);
	}

	/** The address the person opens, as the terminal shows it. */
	async signInAddress(): Promise<URL> {
		const [address] = await this.waitFor(/https?:\/\/\S+\/cli\/login\?\S+(?=\n)/);

		return new URL(address);
	}
}

/** Approves like the dashboard and follows the browser to the last page. */
export async function approveInBrowser(
	run: CliRun,
	opencals: FakeOpencals,
	organization?: string,
): Promise<BrowserPage> {
	const address = await run.signInAddress();
	const code = opencals.approve(address.searchParams.get('challenge') ?? '', { organization });
	const callback = callbackAddress(address, { code });
	const moved = await visit(callback);

	return visit(new URL(moved.location ?? '', callback));
}

export function callbackAddress(address: URL, parameters: Record<string, string>): URL {
	const state = address.searchParams.get('state') ?? '';
	const query = new URLSearchParams({ state, ...parameters });

	return new URL(`http://127.0.0.1:${address.searchParams.get('port')}/callback?${query}`);
}

export interface BrowserPage {
	status: number;
	location: string | undefined;
	headers: Record<string, string | string[] | undefined>;
	text: string;
}

/** One request, without following redirects. */
export async function visit(
	address: URL,
	{ method = 'GET', headers = {} }: { method?: string; headers?: Record<string, string> } = {},
): Promise<BrowserPage> {
	const outgoing = request(address, { method, headers, agent: false }).end();
	const [response] = await once(outgoing, 'response');
	let text = '';
	for await (const chunk of response.setEncoding('utf8')) text += chunk;

	return { status: response.statusCode, location: response.headers.location, headers: response.headers, text };
}
