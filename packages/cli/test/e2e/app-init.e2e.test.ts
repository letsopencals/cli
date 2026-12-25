import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseConfig } from '../../src/app-config/parse-config';
import { useTestSession } from './session';

const NAME = ['--name', 'Meeting Notes'];
const isWindows = process.platform === 'win32';
/** The value of each setting in a `.env` file. */
const settingsOf = (text: string) =>
	Object.fromEntries([...text.matchAll(/^(\w+)=(.*)$/gm)].map(([, name, value]) => [name, value]));

describe('opencals app init', () => {
	const session = useTestSession();
	const inProject = (...path: string[]) => join(session.computer.project, ...path);

	it('makes a project and its app', async () => {
		const { computer, opencals } = session;
		await computer.signIn();
		const run = await computer.run(['app', 'init', ...NAME]);

		expect(run.stderr).toBe('Creating Meeting Notes (meeting-notes) in Example Studio.\n');
		expect(await run.exitCode).toBe(0);
		expect(run.stdout).toContain('Next:\n  cd meeting-notes\n  npm install\n  opencals app dev\n');
		expect(opencals.apps.all).toMatchObject([
			{
				name: 'Meeting Notes',
				handle: 'meeting-notes',
				config: { appUrl: 'http://localhost:3000', embedded: true, accessModes: ['personal'], complianceUrl: null },
			},
		]);

		const [app] = opencals.apps.all;
		const file = parseConfig(computer.read('meeting-notes/opencals.app.toml'), 'opencals.app.toml');
		expect(file).toMatchObject({
			clientId: app?.clientId,
			pulledVersion: 1,
			name: 'Meeting Notes',
			url: 'http://localhost:3000',
			complianceUrl: '/api/compliance',
			permissions: ['appointments.view'],
			dev: { command: 'npm run dev', port: 3000 },
		});
		expect(file.extensions.map(({ handle }) => handle)).toEqual(['appointment-note', 'add-note']);
		for (const { path } of file.extensions) {
			expect(existsSync(inProject('meeting-notes/app/(extensions)', path, 'page.tsx'))).toBe(true);
		}

		expect(computer.read('meeting-notes/opencals.server.ts')).toContain("export const APP_HANDLE = 'meeting-notes';");
		expect(JSON.parse(computer.read('meeting-notes/package.json'))).toMatchObject({ name: 'meeting-notes' });
	});

	it('writes the secrets into .env.local only, for the owner only and ignored by git', async () => {
		const { computer, opencals } = session;
		await computer.signIn();
		await computer.run(['app', 'init', 'notes', ...NAME]);
		const settings = settingsOf(computer.read('notes/.env.local'));

		expect(settings).toMatchObject({
			OPENCALS_API_URL: opencals.origin,
			OPENCALS_DASHBOARD_URL: 'https://dashboard.example.com',
			APP_BASE_URL: 'http://localhost:3000',
			OPENCALS_CLIENT_ID: opencals.apps.all[0]?.clientId,
			OPENCALS_TOKEN_KEY: expect.stringMatching(/^[0-9a-f]{64}$/),
		});
		// Compared this way so that a failure doesn't print them.
		for (const name of ['OPENCALS_CLIENT_SECRET', 'OPENCALS_WEBHOOK_SECRET']) {
			expect(opencals.secrets.has(settings[name] ?? ''), name).toBe(true);
		}
		if (!isWindows) expect(statSync(inProject('notes/.env.local')).mode & 0o777).toBe(0o600);

		const secrets = [...opencals.secrets, settings.OPENCALS_TOKEN_KEY ?? ''];
		for (const name of computer.files.filter((file) => !file.endsWith('.env.local'))) {
			if (!statSync(inProject(name)).isFile()) continue;
			const text = computer.read(name);
			expect(secrets.some((secret) => text.includes(secret)), name).toBe(false);
		}

		const git = (...args: string[]) =>
			execFileSync('git', args, { cwd: inProject('notes'), encoding: 'utf8', env: { PATH: process.env.PATH, HOME: computer.home } });
		git('init', '-q');
		const untracked = git('status', '--porcelain', '-uall');
		expect(untracked).toContain('opencals.app.toml');
		expect(untracked).toContain('.gitignore');
		expect(untracked).not.toContain('.env.local');
	});

	it('answers --json without a secret, and uses the names it is given', async () => {
		const { computer, opencals } = session;
		await computer.signIn();
		const args = ['app', 'init', 'my folder', ...NAME, '--handle', 'other-notes', '--config', 'local', '--json'];
		const run = await computer.run(args, { hasTerminal: false });

		expect(run.json).toEqual({
			status: 'created',
			app: { id: 'app-1', name: 'Meeting Notes', handle: 'other-notes', clientId: opencals.apps.all[0]?.clientId },
			organization: expect.objectContaining({ name: 'Example Studio' }),
			folder: inProject('my folder'),
			configFile: 'opencals.app.local.toml',
		});
		expect(computer.files).toContain(join('my folder', 'opencals.app.local.toml'));
	});

	it('asks for the name', async () => {
		const { computer, opencals } = session;
		await computer.signIn();
		const run = computer.start(['app', 'init']);
		await run.waitFor(/Name of the app:/);
		run.type('Café Notes');

		expect(await run.exitCode).toBe(0);
		expect(opencals.apps.all).toMatchObject([{ name: 'Café Notes', handle: 'cafe-notes' }]);
	});

	it('uses the empty folder it runs in', async () => {
		const { computer } = session;
		await computer.signIn();
		const run = await computer.run(['app', 'init', '.', ...NAME]);

		expect(run.stdout).not.toContain('  cd ');
		expect(computer.files).toContain('opencals.app.toml');
	});

	it('runs as npm create @opencals/app', async () => {
		const { computer } = session;
		await computer.signIn();
		const run = await computer.run(['notes', ...NAME], { program: 'create-app' });

		expect(run.stderr).toContain('Creating Meeting Notes');
		expect(await run.exitCode).toBe(0);
		expect(computer.files).toContain(join('notes', 'opencals.app.toml'));
	});

	describe('creates nothing', () => {
		const refused = async (args: string[], options = {}) => {
			const run = await session.computer.run(['app', 'init', ...args, '--json'], options);

			return { exitCode: await run.exitCode, error: run.json.error as { code: string; message: string } };
		};

		it('without a login', async () => {
			expect(await refused(NAME)).toMatchObject({ exitCode: 1, error: { code: 'not_signed_in' } });
			expect(session.computer.files).toEqual([]);
		});

		it('with a deploy token, and doesn’t send it', async () => {
			const { opencals } = session;
			const environment = { OPENCALS_DEPLOY_TOKEN: opencals.addLogin({ kind: 'deploy' }) };

			expect(await refused(NAME, { environment })).toMatchObject({ exitCode: 1, error: { code: 'login_required' } });
			expect(opencals.requests).toEqual([]);
		});

		it('in a folder that isn’t empty', async () => {
			const { computer, opencals } = session;
			await computer.signIn();
			mkdirSync(inProject('notes'));
			computer.write('notes/mine.txt', 'mine');
			computer.write('file', 'mine');

			expect(await refused(['notes', ...NAME])).toMatchObject({ exitCode: 1, error: { code: 'folder_not_empty' } });
			expect(await refused(['file', ...NAME])).toMatchObject({ exitCode: 1, error: { code: 'folder_not_usable' } });
			expect(computer.files).toEqual(['file', 'notes', join('notes', 'mine.txt')]);
			expect(opencals.apps.all).toEqual([]);
		});

		it.each([
			[[], 'Add --name <name>'],
			[['--name', '予約'], 'Add --handle <handle>'],
			[[...NAME, '--handle', 'Not Valid'], '--handle can only have'],
			[['--name', ' '], 'needs a name'],
			[[...NAME, '--config', '../x'], '--config'],
		])('with %j', async (args, message) => {
			await session.computer.signIn();
			const { exitCode, error } = await refused(args, { hasTerminal: false });

			expect(exitCode).toBe(2);
			expect(error.message).toContain(message);
			expect(session.opencals.apps.all).toEqual([]);
			expect(session.computer.files).toEqual([]);
		});

		it('when the handle is taken', async () => {
			const { computer, opencals } = session;
			await computer.signIn();
			opencals.apps.add({ handle: 'meeting-notes' });

			const { exitCode, error } = await refused(NAME);
			expect(exitCode).toBe(1);
			expect(error).toMatchObject({ code: 'APP_HANDLE_TAKEN', message: expect.stringContaining('--handle') });
			expect(computer.files).toEqual([]);
		});

		it('at the limit of apps, and leaves the folder that was there', async () => {
			const { computer, opencals } = session;
			await computer.signIn();
			mkdirSync(inProject('notes'));
			for (let index = 0; index < 50; index += 1) opencals.apps.add({ handle: `app-${index}` });

			expect((await refused(['notes', ...NAME])).error).toMatchObject({
				code: 'APP_LIMIT',
				message: expect.stringContaining('at most 50 apps'),
			});
			expect(computer.files).toEqual(['notes']);
		});

		it('and says so when it can’t know that', async () => {
			const { computer, opencals } = session;
			await computer.signIn();
			opencals.planAnswer('POST /cli/apps', { status: 502 });

			expect((await refused(NAME)).error.message).toContain('may have been created all the same');
			expect(computer.files).toEqual([]);
		});

		it('when it is interrupted at the question', async () => {
			const { computer, opencals } = session;
			await computer.signIn();
			const run = computer.start(['app', 'init']);
			await run.waitFor(/Name of the app:/);
			run.interrupt();

			expect(await run.exitCode).not.toBe(0);
			expect(opencals.apps.all).toEqual([]);
			expect(computer.files).toEqual([]);
		});
	});

	it('finishes when it is interrupted while the app is made, so its secrets aren’t lost', async () => {
		const { computer, opencals } = session;
		await computer.signIn();
		const run = computer.start(['app', 'init', ...NAME]);
		await run.waitFor(/Creating/);
		run.interrupt();
		const exitCode = await run.exitCode;

		const isComplete = computer.files.includes(join('meeting-notes', '.env.local'));
		expect([exitCode, opencals.apps.all.length, isComplete]).toEqual(isComplete ? [0, 1, true] : [1, 0, false]);
		if (!isComplete) expect(computer.files).toEqual([]);
	});

	it('says how to go on when the app exists and its settings can’t be written', async () => {
		const { computer, opencals } = session;
		await computer.signIn();
		const { app, ...answer } = createdAnswer(opencals.apps.add());
		opencals.planAnswer('POST /cli/apps', { status: 201, body: { app: { ...app, clientId: null }, ...answer } });
		const run = await computer.run(['app', 'init', 'notes', ...NAME, '--json']);

		expect(await run.exitCode).toBe(1);
		expect(run.json).toMatchObject({
			error: {
				code: 'app_created_without_settings',
				message: expect.stringMatching(/was created[^]+opencals app link[^]+new client secret and a new webhook secret/),
			},
		});
		expect(computer.files).toContain(join('notes', 'package.json'));
		expect(computer.files).not.toContain(join('notes', '.env.local'));
	});

	it.skipIf(isWindows || process.getuid?.() === 0)('explains a folder it can’t write to', async () => {
		const { computer, opencals } = session;
		await computer.signIn();
		mkdirSync(inProject('locked'), { mode: 0o500 });
		const run = await computer.run(['app', 'init', 'locked/notes', ...NAME]);
		chmodSync(inProject('locked'), 0o700);

		expect(await run.exitCode).toBe(1);
		expect(run.stderr).not.toMatch(/\n\s+at /);
		expect(opencals.apps.all).toEqual([]);
	});

	function createdAnswer(app: ReturnType<typeof session.opencals.apps.add>) {
		const secrets = { clientSecret: 'made-up-client-secret', webhookSecret: 'made-up-webhook-secret' };
		for (const secret of Object.values(secrets)) session.opencals.secrets.add(secret);

		return { app: { ...app, fingerprint: 'f' }, ...secrets };
	}
});

describe('the bundled template', () => {
	const read = (name: string) => readFileSync(new URL(`../../template/${name}`, import.meta.url), 'utf8');

	it('describes a developer’s own app', () => {
		const readme = read('README.md');

		expect(readme).toMatch(/^# Your Opencals app\n/);
		expect(readme).toContain('opencals app dev');
		expect(readme).toContain('opencals app deploy');
		expect(readme).not.toMatch(/app template\n|CONTRIBUTING|SECURITY\.md/);
	});
});
