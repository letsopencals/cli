import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cloudflaredBuild } from '../../src/dev/cloudflared-release';
import type { CliRun, RunOptions } from '../support/cli-run';
import type { FakeApp } from '../support/fake-apps';
import { freePort } from '../support/free-port';
import { endAll, isRunning, until, writtenIds } from '../support/processes';
import { useTestSession } from './session';

const FILE = 'opencals.app.toml';
const TUNNEL = 'https://my-tunnel.example.com';
const QUICK_TUNNEL = 'https://four-words-in-one.trycloudflare.com';
const SERVER = fileURLToPath(new URL('../support/fake-dev-server.mjs', import.meta.url));
const isWindows = process.platform === 'win32';
const hasPython = !isWindows && spawnSync('python3', ['--version']).status === 0;

describe('opencals app dev', () => {
	const session = useTestSession();
	let app: FakeApp;
	let port: number;

	beforeEach(async () => {
		port = await freePort();
		app = session.opencals.apps.add({ installCount: 2 });
		await session.computer.signIn();
		await session.computer.run(['app', 'link', '--client-id', app.clientId]);
		setDev(`node "${SERVER}"`);
		session.computer.write('.env.local', 'OPENCALS_CLIENT_SECRET=x\n');
	});
	// Before the session removes the folder, which has the ids.
	afterEach(() => endAll(session.computer.folder));

	function setDev(command: string): void {
		const [settings] = session.computer.read(FILE).split('[dev]');
		session.computer.write(FILE, `${settings}[dev]\ncommand = '${command}'\nport = ${port}\n`);
	}
	const edit = (from: string, to: string) =>
		session.computer.write(FILE, session.computer.read(FILE).replace(from, to));

	const start = (args: string[] = [], options: RunOptions = {}) =>
		session.computer.start(['app', 'dev', '--tunnel-url', TUNNEL, ...args], {
			...options,
			environment: { NO_COLOR: '1', ...options.environment },
		});
	/** Agrees to the command, and waits until the app runs. */
	const startAndAgree = async (args?: string[], options?: RunOptions) => {
		const started = start(args, options);
		await started.waitFor(/Run it, now and the next times\?/);
		started.type('y');
		await started.waitFor(/Press Ctrl\+C to stop/);

		return started;
	};
	const stop = async (started: CliRun) => {
		started.interrupt();

		return started.exitCode;
	};
	const devConfigs = () =>
		session.opencals
			.requestsTo(`PUT /cli/apps/${app.id}/dev-config`)
			.map(({ body }) => JSON.parse(body) as { schema: number; config: Record<string, unknown> });
	const expectNothingRuns = () =>
		until(() => !writtenIds(session.computer.folder).some(isRunning), 'every process is gone');
	const startedCommands = () =>
		session.computer.startedPrograms.filter(({ program }) => program.includes('fake-dev-server')).length;

	it.skipIf(isWindows)('runs the app, points it at the tunnel, and stops without a trace', async () => {
		const { computer, opencals } = session;
		const text = computer.read(FILE);
		const files = computer.files;
		const { mtimeMs } = statSync(join(computer.project, FILE));
		const started = await startAndAgree();

		expect(started.stderr).toContain('dev | server is ready');
		expect(started.stderr).toContain(`Meeting Notes runs at ${TUNNEL}`);
		expect(started.stderr).toContain('https://dashboard.example.com/oauth/install/meeting-notes');
		expect(started.stderr).toMatch(/^Meeting Notes: changes to the live settings\n\n {2}~ url/m);
		expect(devConfigs()).toEqual([
			{
				schema: 1,
				config: expect.objectContaining({
					appUrl: TUNNEL,
					redirectUrls: [`${TUNNEL}/auth/callback`],
					complianceUrl: `${TUNNEL}/api/compliance`,
				}),
			},
		]);
		expect(writtenIds(computer.folder)).toHaveLength(2);

		expect(await stop(started)).toBe(0);
		expect(started.stdout).toContain(`Meeting Notes still points at ${TUNNEL} until the next opencals app dev`);
		await expectNothingRuns();
		expect(computer.read(FILE)).toBe(text);
		expect(statSync(join(computer.project, FILE)).mtimeMs).toBe(mtimeMs);
		expect(computer.files).toEqual(files);
		expect(app.currentVersion).toBe(12);
		expect(opencals.apps.all).toHaveLength(1);
	});

	it.skipIf(isWindows)('gives the dev server its settings, over those around it, and no credentials', async () => {
		const environment = { APP_BASE_URL: 'https://old.example.com', PORT: '1', OPENCALS_DEPLOY_TOKEN: ' ', MINE: 'yes' };
		const started = await startAndAgree([], { environment });
		await stop(started);

		const given = JSON.parse(readFileSync(join(session.computer.folder, 'server-environment.json'), 'utf8')) as Record<
			string,
			string
		>;
		expect(given).toMatchObject({
			APP_BASE_URL: TUNNEL,
			OPENCALS_CLIENT_ID: app.clientId,
			OPENCALS_API_URL: session.opencals.origin,
			OPENCALS_DASHBOARD_URL: 'https://dashboard.example.com',
			PORT: String(port),
			MINE: 'yes',
		});
		expect(Object.keys(given)).not.toContain('OPENCALS_DEPLOY_TOKEN');
		for (const secret of session.opencals.secrets) expect(JSON.stringify(given)).not.toContain(secret);
	});

	it.skipIf(isWindows)('keeps the path of url, and only the origin for the paths and the dev server', async () => {
		edit('url = "https://my-app.example.com"', 'url = "https://my-app.example.com/dashboard?tab=notes"');
		const started = await startAndAgree(['--json']);
		await stop(started);

		expect(devConfigs()[0]?.config).toMatchObject({
			appUrl: `${TUNNEL}/dashboard?tab=notes`,
			redirectUrls: [`${TUNNEL}/auth/callback`],
			complianceUrl: `${TUNNEL}/api/compliance`,
		});
		const given = readFileSync(join(session.computer.folder, 'server-environment.json'), 'utf8');
		expect(JSON.parse(given)).toMatchObject({ APP_BASE_URL: TUNNEL });
		expect(started.stderr).toContain(`Meeting Notes runs at ${TUNNEL}/dashboard?tab=notes\n`);
		expect(started.stderr).toContain(`On this computer: http://localhost:${port}/dashboard?tab=notes\n`);
		expect(started.json).toMatchObject({ pointsAt: `${TUNNEL}/dashboard?tab=notes` });
	});

	it.skipIf(isWindows)('answers as JSON when it is stopped', async () => {
		const started = start(['--json', '--no-input'], { hasTerminal: false });
		await started.waitFor(/Press Ctrl\+C to stop/);
		await stop(started);

		expect(started.json).toEqual({
			status: 'stopped',
			app: { id: app.id, name: app.name, handle: app.handle, clientId: app.clientId },
			configFile: FILE,
			pointsAt: TUNNEL,
		});
	});

	describe('the command under [dev]', () => {
		it('runs nothing after a no', async () => {
			const started = start();
			await started.waitFor(/fake-dev-server\.mjs"\nRun it/);
			started.type('n');

			expect(await started.exitCode).toBe(0);
			expect(started.stdout).toBe('Nothing was started.\n');
			expect(startedCommands()).toBe(0);
			expect(devConfigs()).toEqual([]);
		});

		it.skipIf(isWindows)('is asked about once, and again when it changed', async () => {
			await stop(await startAndAgree());
			const second = start();
			await second.waitFor(/Press Ctrl\+C to stop/);
			expect(second.stderr).not.toContain('Run it');
			await stop(second);

			setDev(`node "${SERVER}" stubborn`);
			const third = start();
			await third.waitFor(/stubborn\nRun it/);
			third.type('n');
			await third.exitCode;
			expect(session.computer.files).toEqual(['.env.local', FILE]);
		});

		it('needs --no-input where nobody can be asked', async () => {
			const started = await session.computer.run(['app', 'dev', '--tunnel-url', TUNNEL], { hasTerminal: false });

			expect(await started.exitCode).toBe(3);
			expect(started.stderr).toContain('fake-dev-server.mjs');
			expect(started.stderr).toContain('--no-input');
			expect(startedCommands()).toBe(0);
		});

		it.skipIf(isWindows)('is shown and run with --no-input, which agrees to it for this run only', async () => {
			const started = start(['--no-input'], { hasTerminal: false });
			await started.waitFor(/Running node .*fake-dev-server\.mjs/);
			await started.waitFor(/Press Ctrl\+C to stop/);
			await stop(started);

			const next = start();
			await next.waitFor(/Run it/);
			next.type('n');
			await next.exitCode;
		});

		it('is refused when it can’t be shown as it is', async () => {
			setDev('npm run dev\u200b');
			const started = await session.computer.run(['app', 'dev', '--tunnel-url', TUNNEL]);

			expect(await started.exitCode).toBe(2);
			expect(started.stderr).toContain("dev.command: holds characters that can't be shown");
		});
	});

	describe('before anything starts', () => {
		const failing = async (args: string[] = [], options: RunOptions = {}) => {
			const failed = await session.computer.run(['app', 'dev', '--tunnel-url', TUNNEL, ...args], options);
			expect(startedCommands()).toBe(0);
			expect(devConfigs()).toEqual([]);

			return failed;
		};

		it('refuses a deploy token, without a request', async () => {
			const token = session.opencals.addLogin({ kind: 'deploy', appId: app.id });
			const before = session.opencals.requests.length;

			expect((await failing([], { environment: { OPENCALS_DEPLOY_TOKEN: token } })).stderr).toContain(
				"opencals app dev needs a person's login",
			);
			expect(session.opencals.requests).toHaveLength(before);
		});

		it('says that [dev] is missing', async () => {
			session.computer.write(FILE, session.computer.read(FILE).split('[dev]')[0] ?? '');
			const failed = await failing();

			expect(await failed.exitCode).toBe(2);
			expect(failed.stderr).toContain('[dev]: is missing');
		});

		it('says that the port is taken', async () => {
			const other = createServer().listen(port, '127.0.0.1');
			await once(other, 'listening');
			const failed = await failing(['--no-input']);
			other.close();

			expect(await failed.exitCode).toBe(1);
			expect(failed.stderr).toContain(`Port ${port} is already in use`);
			expect(failed.stderr).toContain('or remove the port line there: then the CLI picks a free one.');
		});

		it('needs a port in the file for a tunnel that goes to one', async () => {
			edit(`port = ${port}`, '');
			const failed = await failing(['--no-input']);

			expect(await failed.exitCode).toBe(2);
			expect(failed.stderr).toContain(`Set port under [dev] in ${FILE}`);
		});

		it('says so when the port was taken while it asked', async () => {
			const started = start();
			await started.waitFor(/Run it/);
			const other = createServer().listen(port, '127.0.0.1');
			await once(other, 'listening');
			started.type('y');
			const exitCode = await started.exitCode;
			other.close();

			expect(exitCode).toBe(1);
			expect(started.stderr).toContain(`Port ${port} is already in use`);
			expect(started.stderr).not.toContain('still points at');
			expect(startedCommands()).toBe(0);
			expect(devConfigs()).toEqual([]);
		});

		it('names the organization when the app is another one’s', async () => {
			edit(app.clientId, 'oc_client_other');

			expect((await failing()).stderr).toContain('Example Studio has no app with the client id oc_client_other');
		});

		it.each([
			'http://my-tunnel.example.com',
			'https://my-tunnel.example.com/path',
			'https://my-tunnel.example.com?query',
			'https://my-tunnel.example.com#',
			'https://user:hunter2@example.com',
			'my-tunnel.example.com',
			'',
		])('refuses the tunnel address "%s"', async (address) => {
			const failed = await failing(['--tunnel-url', address]);

			expect(await failed.exitCode).toBe(2);
			expect(failed.stderr).toContain('--tunnel-url must be an https address without a path');
			expect(failed.stderr).not.toContain('hunter2');
		});

		it('asks for the dashboard of another server', async () => {
			const failed = await failing(['--server', session.opencals.origin]);

			expect(await failed.exitCode).toBe(2);
			expect(failed.stderr).toContain('--dashboard');
		});
	});

	describe('.env.local', () => {
		const stderrWith = async (text: string) => {
			session.computer.write('.env.local', text);
			const started = start();
			await started.waitFor(/Run it/);
			started.type('y');
			await started.waitFor(/dev \| server is ready/);
			started.interrupt();
			await started.exitCode;

			return started.stderr;
		};

		it.skipIf(isWindows)('gets a note without the client secret, and is never printed', async () => {
			const note = await stderrWith('OPENCALS_CLIENT_SECRET=\n# OPENCALS_CLIENT_SECRET=abc\nOTHER=hunter2\n');

			expect(note).toContain(".env.local has no OPENCALS_CLIENT_SECRET");
			expect(note).toContain("on the app's page in the dashboard");
			expect(note).not.toMatch(/hunter2|abc/);
		});

		it.skipIf(isWindows)('gets a note with another app’s client id', async () => {
			const note = await stderrWith('OPENCALS_CLIENT_ID="oc_client_other" # mine\nexport OPENCALS_CLIENT_SECRET=x\n');

			expect(note).toContain('OPENCALS_CLIENT_ID in .env.local is another app');
			expect(note).not.toContain('oc_client_other');
		});

		it.skipIf(isWindows)('gets none when it is right', async () => {
			expect(await stderrWith(`OPENCALS_CLIENT_ID=${app.clientId}\nOPENCALS_CLIENT_SECRET=x\n`)).not.toContain(
				'.env.local',
			);
		});
	});

	describe('when something fails', () => {
		it.skipIf(isWindows)('stops everything when Opencals refuses, with its reason', async () => {
			app.isUsedOutside = true;
			const started = start(['--no-input']);

			expect(await started.exitCode).toBe(1);
			expect(started.stderr).toContain('The app is listed, or a store none of');
			expect(started.stderr).not.toMatch(/runs at|still points at/);
			expect(writtenIds(session.computer.folder)).toHaveLength(2);
			await expectNothingRuns();
		});

		it('names a refused setting as the file does', async () => {
			edit('"appointments.view"', '"appointments.nope"');
			const started = start(['--no-input']);

			expect(await started.exitCode).toBe(2);
			expect(started.stderr).toContain('access.permissions: Unknown permission keys: appointments.nope');
		});

		it('ends with the last lines of a dev server that ends', async () => {
			setDev(`node "${SERVER}" fails`);
			const started = start(['--no-input']);

			expect(await started.exitCode).toBe(1);
			expect(started.stderr).toContain('The dev server ended with exit code 2. The last lines it printed:');
			expect(started.stderr).toContain('dev | SyntaxError in your code');
			expect(devConfigs()).toEqual([]);
			if (!isWindows) await expectNothingRuns();
		});

		it.skipIf(isWindows)('says where the app points when a program ends later', async () => {
			const started = await startAndAgree();
			process.kill(Number(readFileSync(join(session.computer.folder, 'server.pid'), 'utf8')), 'SIGKILL');

			expect(await started.exitCode).toBe(1);
			expect(started.stderr).toContain('The dev server ended with');
			expect(started.stderr).toContain(`still points at ${TUNNEL}`);
			await expectNothingRuns();
		});

		it.skipIf(isWindows)('doesn’t wait for a request that hangs when it is stopped', async () => {
			session.opencals.planAnswer(`PUT /cli/apps/${app.id}/dev-config`, { status: 200, hangs: true });
			const started = start(['--no-input']);
			await until(() => devConfigs().length === 1, 'the request');
			const stoppedAt = performance.now();

			expect(await stop(started)).toBe(0);
			expect(performance.now() - stoppedAt).toBeLessThan(5_000);
			expect(started.stdout).toContain('still points at');
			await expectNothingRuns();
		});
	});

	describe('while it runs', () => {
		it.skipIf(isWindows)('applies each save, and reports a broken file without applying it', async () => {
			const started = await startAndAgree();
			edit('name = "Meeting Notes"', 'name = "Better Notes"');
			await started.waitFor(/~ name +Meeting Notes → Better Notes\n\nApplied opencals\.app\.toml\./);
			expect(app.config).toMatchObject({ name: 'Better Notes', appUrl: TUNNEL });

			edit('embedded = true', 'embeded = true');
			await started.waitFor(/embeded: isn't a key[^]*This save wasn't applied/);
			expect(devConfigs()).toHaveLength(2);

			edit('embeded = true', 'embedded = true');
			await started.waitFor(/was saved\. The app has its settings already/);
			expect(devConfigs()).toHaveLength(2);
			expect(await stop(started)).toBe(0);
		});

		it.skipIf(isWindows)('calls the app by its new name after a save, and gives no number of stores', async () => {
			const started = await startAndAgree(['--json']);
			app.installCount = 3;
			edit('name = "Meeting Notes"', 'name = "Better Notes"');
			await started.waitFor(/Better Notes: changes to the live settings\n\n {2}~ name +Meeting Notes → Better Notes/);
			await stop(started);

			expect(started.stderr).not.toMatch(/\d+ stores?\)/);
			expect(started.json).toMatchObject({ app: { name: 'Better Notes' } });

			edit('name = "Better Notes"', 'name = "Best Notes"');
			const next = start();
			await next.waitFor(/Best Notes runs at/);
			await stop(next);
			expect(next.stdout).toContain('Best Notes still points at');
		});

		it.skipIf(isWindows)('makes no versions, however often the file is saved', async () => {
			const started = await startAndAgree();
			for (let save = 1; save <= 12; save++) {
				session.computer.write(FILE, session.computer.read(FILE).replace(/^name = .*$/m, `name = "Save ${save}"`));
				await until(() => app.config.name === `Save ${save}`, `save ${save} is applied`);
			}

			expect(devConfigs()).toHaveLength(13);
			expect(app.currentVersion).toBe(12);
			await stop(started);
			expect(started.stderr).not.toContain('Warning');
		});

		it.skipIf(isWindows)('keeps running after a refusal, and sends the next save', async () => {
			const started = await startAndAgree();
			edit('"appointments.view"', '"appointments.nope"');
			await started.waitFor(/Unknown permission keys: appointments\.nope\n.*wasn't applied/);
			app.isUsedOutside = true;
			edit('"appointments.nope"', '"orders.view"');
			await started.waitFor(/The app is listed/);
			app.isUsedOutside = false;
			edit('"orders.view"', '"appointments.view"');
			await started.waitFor(/Applied opencals\.app\.toml/);

			expect(await stop(started)).toBe(0);
		});

		it.skipIf(isWindows)('ends when the login has ended', async () => {
			const started = await startAndAgree();
			session.opencals.logins.clear();
			edit('name = "Meeting Notes"', 'name = "Better Notes"');

			expect(await started.exitCode).toBe(1);
			expect(started.stderr).toContain('Run opencals login to sign in again');
			await expectNothingRuns();
		});

		it.skipIf(isWindows)('leaves [dev] and another app for the next start', async () => {
			const started = await startAndAgree();
			setDev(`node "${SERVER}" stubborn`);
			await started.waitFor(/A change under \[dev\] counts from the next opencals app dev/);
			edit(app.clientId, 'oc_client_other');
			await started.waitFor(/client_id names another app now/);

			expect(devConfigs()).toHaveLength(1);
			expect(startedCommands()).toBe(1);
			await stop(started);
		});

		it.skipIf(isWindows)('applies what was saved while a request was on its way', async () => {
			const route = `PUT /cli/apps/${app.id}/dev-config`;
			const started = await startAndAgree();
			session.opencals.planAnswer(route, { status: 503, delay: 1_500 });
			edit('name = "Meeting Notes"', 'name = "First"');
			await until(() => devConfigs().length === 2, 'the first save is sent');
			edit('name = "First"', 'name = "Second"');
			await started.waitFor(/has a problem right now \(503\)/);
			await started.waitFor(/Applied opencals\.app\.toml/);

			expect(devConfigs().map(({ config }) => config.name)).toEqual(['Meeting Notes', 'First', 'Second']);
			await stop(started);
		});
	});

	it.skipIf(isWindows)('leaves settings that no version has, and a deploy replaces them', async () => {
		const { computer } = session;
		await stop(await startAndAgree());
		expect((await computer.run(['app', 'versions'])).stdout).toContain('None is live now');

		const deployed = await computer.run(['app', 'deploy', '--allow-deletes'], { hasTerminal: false });
		expect(await deployed.exitCode).toBe(0);
		expect(deployed.stderr).not.toContain('Changed outside this file');
		expect(app.config.appUrl).toBe('https://my-app.example.com');
	});

	describe('with a tunnel of its own', () => {
		const build = cloudflaredBuild(process.platform, process.arch);
		const cloudflared = () => {
			const { home } = session.computer;
			const cache = isWindows
				? join(home, 'AppData', 'Local', 'opencals-cli', 'cache')
				: join(home, '.cache', 'opencals-cli');

			return join(cache, `2026.12.2-${build.address.split('/').at(-1)?.replace('.tgz', '')}`);
		};
		const keepCloudflared = (content: string) => {
			mkdirSync(join(cloudflared(), '..'), { recursive: true, mode: 0o700 });
			writeFileSync(cloudflared(), content, { mode: 0o700 });
		};
		const environment = { TEST_CLOUDFLARED_HASH: build.programHash, FAKE_TUNNEL: 'works' };
		const startTunnel = (options: RunOptions = {}) =>
			session.computer.start(['app', 'dev', '--no-input'], { environment, ...options });
		const startedTunnels = () =>
			session.computer.startedPrograms.filter(({ program }) => program.includes('cloudflared'));

		it.skipIf(isWindows)('starts it first, and gives its address to the dev server and to Opencals', async () => {
			keepCloudflared('a cloudflared for tests');
			const started = startTunnel();
			await started.waitFor(/Press Ctrl\+C to stop/);

			expect(started.stderr).toContain(`Meeting Notes runs at ${QUICK_TUNNEL}`);
			expect(started.stderr).not.toContain('Downloading');
			expect(devConfigs()[0]?.config.appUrl).toBe(QUICK_TUNNEL);
			expect(startedTunnels()).toHaveLength(1);
			expect(startedTunnels()[0]).toMatchObject({ program: cloudflared(), args: expect.arrayContaining(['--config']) });
			expect(await stop(started)).toBe(0);
			expect(started.stdout).toContain(`still points at ${QUICK_TUNNEL}`);
			await expectNothingRuns();
		});

		it.skipIf(isWindows)('goes to a free port when the file has none, which the dev server gets as PORT', async () => {
			keepCloudflared('a cloudflared for tests');
			edit(`port = ${port}`, '');
			const started = startTunnel();
			const [, picked] = await started.waitFor(/On this computer: http:\/\/localhost:(\d+)\n[^]*Press Ctrl\+C to stop/);
			const answer = await fetch(`http://localhost:${picked}`);
			await stop(started);

			expect(Number(picked)).toBeGreaterThanOrEqual(10_000);
			expect(Number(picked)).toBeLessThanOrEqual(32_767);
			expect(await answer.text()).toBe('ok');
			expect(startedTunnels()[0]?.args).toContain(`http://localhost:${picked}`);
			const given = readFileSync(join(session.computer.folder, 'server-environment.json'), 'utf8');
			expect(JSON.parse(given)).toMatchObject({ PORT: picked });
		});

		it('says to run it again when the picked port is taken before the dev server starts', async () => {
			keepCloudflared('a cloudflared for tests');
			edit(`port = ${port}`, '');
			const started = startTunnel({ environment: { ...environment, FAKE_TUNNEL: 'takes the port' } });

			expect(await started.exitCode).toBe(1);
			expect(started.stderr).toMatch(/Port \d{5} is already in use\. Run opencals app dev again: it picks another one\./);
			expect(startedCommands()).toBe(0);
			expect(devConfigs()).toEqual([]);
		});

		it('runs no other program found in its place', async () => {
			keepCloudflared('something else');
			const started = startTunnel();

			expect(await started.exitCode).toBe(1);
			expect(started.stderr).toContain("The tunnel program couldn't be downloaded from GitHub");
			expect(startedTunnels()).toEqual([]);
			expect(startedCommands()).toBe(0);
		});

		it('ends with the reason when there is no tunnel', async () => {
			keepCloudflared('a cloudflared for tests');
			const started = startTunnel({ environment: { ...environment, FAKE_TUNNEL: 'refused' } });

			expect(await started.exitCode).toBe(1);
			expect(started.stderr).toContain('429 Too Many Requests');
			expect(started.stderr).toContain('--tunnel-url');
			expect(startedCommands()).toBe(0);
		});

		it('isn’t downloaded or started with --tunnel-url', async () => {
			const started = start(['--no-input']);
			await started.waitFor(/runs at/);

			expect(existsSync(cloudflared())).toBe(false);
			expect(startedTunnels()).toEqual([]);
			if (!isWindows) await stop(started);
		});

		it.skipIf(!hasPython)('leaves nothing running after Ctrl+C in a terminal', async () => {
			keepCloudflared('a cloudflared for tests');
			setDev(`node "${SERVER}" stubborn`);
			const started = startTunnel({ hasRealTerminal: true });
			await started.waitFor(/Press Ctrl\+C to stop/);
			started.pressCtrlC();
			await started.waitFor(/Stopping/);
			await new Promise((resolve) => setTimeout(resolve, 700));
			started.pressCtrlC();

			expect(await started.exitCode).toBe(0);
			expect(started.stdout).toContain(`still points at ${QUICK_TUNNEL}`);
			await expectNothingRuns();
		});
	});
});
