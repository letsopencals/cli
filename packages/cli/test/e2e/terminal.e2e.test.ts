import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { constants } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { CliRun, RunOptions } from '../support/cli-run';
import type { FakeApp } from '../support/fake-apps';
import { freePort } from '../support/free-port';
import { endAll, isRunning, until, writtenIds } from '../support/processes';
import { screenOf, untilScreen } from '../support/terminal-screen';
import { useTestSession } from './session';

const FILE = 'opencals.app.toml';
const COLUMNS = 100;
const SERVER = fileURLToPath(new URL('../support/fake-dev-server.mjs', import.meta.url));
const DOWN = '\u001b[B';
const ESCAPE = '\u001b';
const hasPython = process.platform !== 'win32' && spawnSync('python3', ['--version']).status === 0;

/** Every test reads the screen as a person sees it in the end, not the characters that made it. */
describe.skipIf(!hasPython)('in a terminal', () => {
	const session = useTestSession();
	afterEach(() => endAll(session.computer.folder));

	const start = (args: string[], options: RunOptions = {}) =>
		session.computer.start(args, { richColumns: COLUMNS, ...options });
	const shows = (run: CliRun, pattern: RegExp) => untilScreen(run, COLUMNS, pattern);
	const finalScreen = async (run: CliRun) => {
		await run.exitCode;

		return screenOf(run.stdout, COLUMNS);
	};
	const edit = (from: string, to: string) =>
		session.computer.write(FILE, session.computer.read(FILE).replace(from, to));

	async function linked(): Promise<FakeApp> {
		const app = session.opencals.apps.add();
		await session.computer.signIn();
		await session.computer.run(['app', 'link', '--client-id', app.clientId]);

		return app;
	}

	/** The cursor is back, and keys work as before. */
	function expectTerminalAsBefore(run: CliRun): void {
		expect(run.stdout.lastIndexOf('\u001b[?25h')).toBeGreaterThanOrEqual(run.stdout.lastIndexOf('\u001b[?25l'));
		const settings = readFileSync(join(session.computer.folder, 'terminal-after.txt'), 'utf8');
		expect(settings).toMatch(/(?<!-)\bicanon\b/);
		expect(settings).toMatch(/(?<!-)\bisig\b/);
		expect(settings).toMatch(/(?<!-)\becho\b/);
	}

	it('app init asks for the name, and ends with the next steps', async () => {
		await session.computer.signIn();
		const run = start(['app', 'init']);
		await shows(run, /\? Name of the app/);
		run.press('My app\r');

		expect(await finalScreen(run)).toBe(
			[
				'▣ Opencals  app init',
				'',
				'✔ Name of the app  My app',
				'✔ Created My app in Example Studio',
				'',
				'╭─ My app is ready ───────────────────────────────────────────────────────────────╮',
				'│                                                                                 │',
				"│  opencals.app.toml  The app's settings. Commit it.                              │",
				"│  .env.local         The app's secrets, for this computer only. Git ignores it.  │",
				'│                                                                                 │',
				'│  Next steps                                                                     │',
				'│  1.  cd my-app                                                                  │',
				'│  2.  npm install                                                                │',
				'│  3.  opencals app dev                                                           │',
				'│                                                                                 │',
				'╰─────────────────────────────────────────────────────────────────────────────────╯',
			].join('\n'),
		);
		expect(await run.exitCode).toBe(0);
		expectTerminalAsBefore(run);
	});

	it('app deploy compares, takes the typed handle, and says what is live', async () => {
		const app = await linked();
		edit('"Meeting Notes"', '"Booking Notes"');
		edit(', "customers.view"', '');
		const run = start(['app', 'deploy']);
		await shows(run, /to continue/);
		run.press('meeting-notes\r');

		expect(await finalScreen(run)).toBe(
			[
				'▣ Opencals  app deploy',
				'',
				'Meeting Notes (14 stores): changes to version 12',
				'',
				'  ~ name        Meeting Notes → Booking Notes',
				'  - permission  customers.view  removed from 14 stores now',
				'',
				'  1 changed · 1 removed',
				'',
				"✔ This removes 1 thing. Type the app's handle, meeting-notes, to continue  meeting-notes",
				'✔ Deployed. Booking Notes is at version 13 now.',
			].join('\n'),
		);
		expect(app.currentVersion).toBe(13);
	});

	describe('the list of app link', () => {
		async function openList(count: number): Promise<CliRun> {
			for (let number = 1; number <= count; number += 1) session.opencals.apps.add({ name: `App ${number}` });
			await session.computer.signIn();
			const run = start(['app', 'link']);
			await shows(run, /Esc to leave/);

			return run;
		}

		it('is moved through with the arrow keys', async () => {
			const run = await openList(3);
			expect(await shows(run, /❯ App 3/)).not.toContain('Type to search');
			run.press(DOWN);
			await shows(run, /❯ App 2/);
			run.press(DOWN + DOWN);
			await shows(run, /❯ App 3/);
			run.press(`${DOWN}\r`);

			const screen = await finalScreen(run);
			expect(screen).toContain('✔ Which app of Example Studio?  App 2\n');
			expect(screen).not.toContain('App 3');
			expect(session.computer.read(FILE)).toContain('name = "App 2"');
			expectTerminalAsBefore(run);
		});

		it('is searched by typing when it is long', async () => {
			const run = await openList(24);
			await shows(run, /and 14 more/);
			run.press('app-7');
			const found = await shows(run, /\? .* {2}app-7\n❯ App 7 {2}app-7\n\n/);
			expect(found).not.toContain('App 8');
			run.press('x');
			await shows(run, /Nothing matches/);
			run.press('\u007f\r');

			expect(await finalScreen(run)).toContain('opencals.app.toml is linked to App 7.');
		});

		it.each([
			['Esc', ESCAPE, 1, '▲ No app was chosen. Nothing was changed.'],
			['Ctrl+C', '\u0003', 130, ''],
		])('is left with %s', async (_, key, exitCode, ending) => {
			const run = await openList(2);
			run.press(key);

			expect(await finalScreen(run)).toContain(`▣ Opencals  app link\n${ending && `\n${ending}`}`.trimEnd());
			expect(await run.exitCode).toBe(exitCode);
			expect(existsSync(join(session.computer.project, FILE))).toBe(false);
			expectTerminalAsBefore(run);
		});
	});

	it.each([4, 10])('keeps the chosen app of a long list in sight in %i rows, without copies', async (rows) => {
		for (let number = 1; number <= 24; number += 1) session.opencals.apps.add({ name: `App ${number}` });
		await session.computer.signIn();
		const run = start(['app', 'link'], { richRows: rows });
		const showsHere = (pattern: RegExp) => untilScreen(run, COLUMNS, pattern, rows);
		await showsHere(/❯ App 24/);
		for (let number = 23; number >= 12; number -= 1) {
			run.press(DOWN);
			const screen = await showsHere(new RegExp(`❯ App ${number} `));
			expect(screen.match(/Which app/g)).toHaveLength(1);
			expect(screen.match(/❯/g)).toHaveLength(1);
		}
		run.press('\r');
		await run.exitCode;

		const screen = await screenOf(run.stdout, COLUMNS, rows);
		expect(screen).toMatch(/^▣ Opencals {2}app link\n\n✔ Which app of Example Studio\? {2}App 12\n✔ /);
	});

	describe.each(['SIGTERM', 'SIGHUP'] as const)('is as before after %s', (signal) => {
		const end = (run: CliRun) => {
			process.kill(Number(readFileSync(join(session.computer.folder, 'cli.pid'), 'utf8')), signal);

			return run.exitCode;
		};

		it('at the list', async () => {
			session.opencals.apps.add();
			await session.computer.signIn();
			const run = start(['app', 'link']);
			await shows(run, /Esc to leave/);

			expect(await end(run)).toBe(128 + constants.signals[signal]);
			expectTerminalAsBefore(run);
		});

		it('at a question', async () => {
			await session.computer.signIn();
			const run = start(['app', 'init']);
			await shows(run, /\? Name of the app/);
			await wait(50);

			expect(await end(run)).toBe(128 + constants.signals[signal]);
			expectTerminalAsBefore(run);
		});
	});

	it('app dev starts, applies a save, and stops', async () => {
		await linked();
		const port = await freePort();
		const [settings] = session.computer.read(FILE).split('[dev]');
		session.computer.write(FILE, `${settings}[dev]\ncommand = 'node "${SERVER}"'\nport = ${port}\n`);
		session.computer.write('.env.local', 'OPENCALS_CLIENT_SECRET=x\n');
		const run = start(['app', 'dev', '--tunnel-url', 'https://my-tunnel.example.com']);
		await shows(run, /\(y\/N\)/);
		run.press('y\r');

		const started = await shows(run, /dev │ server is ready/);
		expect(started.slice(started.indexOf('✔ Run it'))).toBe(
			[
				'✔ Run it, now and the next times?  yes',
				'✔ Started the dev server',
				'✔ Pointed Meeting Notes at the tunnel',
				'',
				'╭─ Meeting Notes is running ───────────────────────────────────────────────────╮',
				'│                                                                              │',
				'│  Open or install  https://dashboard.example.com/oauth/install/meeting-notes  │',
				'│  Tunnel           https://my-tunnel.example.com                              │',
				`│  This computer    ${`http://localhost:${port}`.padEnd(59)}│`,
				'│                                                                              │',
				'│  Saving opencals.app.toml applies it. Ctrl+C stops.                          │',
				'│                                                                              │',
				'╰──────────────────────────────────────────────────────────────────────────────╯',
				'',
				'dev │ server is ready',
			].join('\n'),
		);

		edit('"Meeting Notes"', '"Booking Notes"');
		await shows(run, /✔ Applied opencals\.app\.toml\n {2}~ name {2}Meeting Notes → Booking Notes/);
		run.pressCtrlC();

		const screen = await finalScreen(run);
		expect(screen).toMatch(/\n✔ Stopped\nBooking Notes still points at https:\/\/my-tunnel\.example\.com until/);
		expect(screen).not.toMatch(/\^C|Stopping/);
		expect(await run.exitCode).toBe(0);
		await until(() => !writtenIds(session.computer.folder).some(isRunning), 'every process is gone');
		expectTerminalAsBefore(run);
	});

	it('shows what a dev server printed that ends before it is ready', async () => {
		await linked();
		const [settings] = session.computer.read(FILE).split('[dev]');
		session.computer.write(FILE, `${settings}[dev]\ncommand = 'node "${SERVER}" fails'\n`);
		edit('[dev]', '[dev]\nport = 28999');
		const run = start(['app', 'dev', '--no-input', '--tunnel-url', 'https://my-tunnel.example.com']);

		const screen = await finalScreen(run);
		expect(screen).toMatch(/✖ Starting the dev server\n/);
		expect(screen.match(/SyntaxError in your code/g)).toHaveLength(1);
		expect(screen).toMatch(/╭─ ✖ Error ─+╮\n[^╰]*The dev server ended with exit code 2\./);
		// Nobody pressed it a first time.
		expect(run.stdout).toContain('Stopping…');
		expect(run.stdout).not.toContain('Press Ctrl+C again');
		expect(await run.exitCode).toBe(1);
	});

	it('puts an error in a box, with each problem of the file', async () => {
		session.computer.write(FILE, 'schema = 1\nnope = 1\n');
		const screen = await finalScreen(start(['app', 'validate']));

		expect(screen).toMatch(/^▣ Opencals {2}app validate\n\n╭─ ✖ opencals\.app\.toml isn't valid ─+╮\n/);
		expect(screen).toMatch(/│ {2}nope +isn't a key of this file/);
	});

	it('is as before after Ctrl+C while a loader runs', async () => {
		await session.computer.signIn();
		session.opencals.planAnswer('GET /cli/me', { status: 200, hangs: true });
		const run = start(['whoami']);
		await shows(run, /Checking the login…/);
		run.pressCtrlC();

		expect((await finalScreen(run)).replace('^C', '')).toBe('');
		expect(await run.exitCode).toBe(130);
		expectTerminalAsBefore(run);
	});

	it('is as before after Ctrl+C at a question', async () => {
		const app = await linked();
		edit('"Meeting Notes"', '"Booking Notes"');
		const run = start(['app', 'deploy']);
		await shows(run, /Apply these changes\? {2}\(y\/N\)/);
		await wait(50);
		run.pressCtrlC();

		expect(await run.exitCode).toBe(130);
		expect(app.currentVersion).toBe(12);
		expectTerminalAsBefore(run);
	});

	it('has no colors with NO_COLOR, and no signs or movement with TERM=dumb', async () => {
		await session.computer.signIn();
		const colorless = start(['app', 'validate'], { environment: { NO_COLOR: '1' } });
		await colorless.exitCode;
		expect(colorless.stdout).toContain('▣ Opencals');
		expect(colorless.stdout).not.toMatch(/\u001b\[[\d;]*m/);

		const plain = start(['whoami'], { environment: { TERM: 'dumb' } });
		await plain.exitCode;
		expect(plain.stdout).toMatch(/^ {2}Server +http/m);
		expect(plain.stdout).not.toMatch(/\u001b|▣/);
	});
});
