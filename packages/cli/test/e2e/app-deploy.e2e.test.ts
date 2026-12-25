import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../../src/app-config/app-config';
import type { RunOptions } from '../support/cli-run';
import type { FakeApp } from '../support/fake-apps';
import { saveVersion } from '../support/fake-versions';
import { useTestSession } from './session';

const FILE = 'opencals.app.toml';
const NO_TERMINAL = { hasTerminal: false };
const hasPython = process.platform !== 'win32' && spawnSync('python3', ['--version']).status === 0;
const PLAIN_QUESTION = /Apply these changes\? \[y\/N\]/;
const HANDLE_QUESTION = /Type the app's handle, meeting-notes, to continue:/;

const session = useTestSession();

const previewRoute = ({ id }: FakeApp) => `POST /cli/apps/${id}/config/preview`;
const deployRoute = ({ id }: FakeApp) => `POST /cli/apps/${id}/config/deploy`;
const current = (app: FakeApp) => app.versions.at(-1);
const tokenFor = ({ id }: FakeApp): RunOptions => ({
	hasTerminal: false,
	environment: { OPENCALS_DEPLOY_TOKEN: session.opencals.addLogin({ kind: 'deploy', appId: id }) },
});

/** An app, a login, and a file with the app's live settings. */
async function linked(config: Partial<AppConfig> = {}, app = {}): Promise<FakeApp> {
	const added = session.opencals.apps.add({ ...app, config });
	await session.computer.signIn();
	await session.computer.run(['app', 'link', '--client-id', added.clientId]);

	return added;
}

function edit(from: string | RegExp, to: string): void {
	const before = session.computer.read(FILE);
	const after = before.replace(from, to);
	if (after === before) throw new Error(`Nothing to replace: ${from}`);
	session.computer.write(FILE, after);
}

const rename = (name = 'New Name') => edit('name = "Meeting Notes"', `name = "${name}"`);
const dropPermission = () => edit(', "customers.view"', '');

async function run(args: string[], options: RunOptions = {}) {
	const finished = await session.computer.run(['app', ...args], options);

	return { exitCode: await finished.exitCode, stdout: finished.stdout, stderr: finished.stderr, finished };
}

async function runJson(args: string[], options: RunOptions = {}) {
	const { finished, ...rest } = await run([...args, '--json'], options);

	return { ...rest, json: finished.json as Record<string, any> };
}

describe('opencals app diff', () => {
	it('shows the changes, applies nothing and exits with 0', async () => {
		const app = await linked();
		rename();
		dropPermission();
		const { exitCode, stdout } = await run(['diff']);

		expect(exitCode).toBe(0);
		expect(stdout).toBe(
			[
				'Meeting Notes (14 stores): changes to version 12',
				'',
				'  ~ name        Meeting Notes → New Name',
				'  - permission  customers.view            removed from 14 stores now',
				'',
				'Nothing was changed. To apply this, run opencals app deploy.',
				'',
			].join('\n'),
		);
		expect(app.currentVersion).toBe(12);
		expect(app.name).toBe('Meeting Notes');
	});

	it('answers as JSON, with a deploy token too', async () => {
		const app = await linked();
		expect((await runJson(['diff'], tokenFor(app))).json).toMatchObject({ status: 'no_changes', changes: [] });
		rename();

		expect((await runJson(['diff'], tokenFor(app))).json).toMatchObject({
			status: 'changes',
			app: { id: app.id, handle: 'meeting-notes' },
			configFile: FILE,
			fromVersion: 12,
			changes: [{ field: 'name', kind: 'changed', before: 'Meeting Notes', after: 'New Name' }],
			removals: 0,
			blocked: [],
		});
	});

	it('says what blocks a deploy', async () => {
		await linked();
		edit('"customers.view"', '"customers.view", "made.up"');
		const { exitCode, stdout } = await run(['diff']);

		expect(exitCode).toBe(0);
		expect(stdout).toContain("Opencals doesn't let this through:\n  access.permissions: Unknown permission keys");
		expect(stdout).not.toContain('run opencals app deploy');
	});

	it('needs a public address for a compliance path', async () => {
		await linked();
		edit('url = "https://my-app.example.com"', 'url = "http://localhost:3000"');
		const { exitCode, stderr } = await run(['diff']);

		expect(exitCode).toBe(2);
		expect(stderr).toContain("Set url to your app's public https address first");
	});
});

describe('opencals app deploy', () => {
	it('has nothing to do right after link', async () => {
		const app = await linked();
		const { exitCode, stdout } = await run(['deploy'], NO_TERMINAL);

		expect(exitCode).toBe(0);
		expect(stdout).toBe(`No changes: Meeting Notes already has the settings of ${FILE}.\n`);
		expect(session.opencals.requestsTo(deployRoute(app))).toEqual([]);
	});

	it('applies every field exactly as it was shown', async () => {
		const app = await linked();
		session.computer.write(
			FILE,
			[
				'schema = 1',
				`client_id = "${app.clientId}"`,
				'pulled_version = 12',
				'name = "Notes"',
				'url = "https://new.example.com"',
				'embedded = true',
				'redirect_urls = ["/a", "/b"]',
				'compliance_url = "/erase"',
				'[access]',
				'modes = ["personal"]',
				'permissions = ["appointments.edit"]',
				'[[extensions]]',
				'handle = "add-note"',
				'target = "order.details.action"',
				'title = "Add note"',
				'path = "/note"',
				'size = "large"',
			].join('\n'),
		);
		const shown = (await runJson(['diff'])).json;
		const { exitCode, json } = await runJson(['deploy', '--allow-deletes'], NO_TERMINAL);

		expect(exitCode).toBe(0);
		expect(json.comparison.changes).toEqual(shown.changes);
		expect(json).toMatchObject({ status: 'deployed', configFile: FILE, version: { number: 13, source: 'cli' } });
		expect(app.config).toEqual({
			name: 'Notes',
			description: null,
			appUrl: 'https://new.example.com',
			embedded: true,
			redirectUrls: ['https://new.example.com/a', 'https://new.example.com/b'],
			complianceUrl: 'https://new.example.com/erase',
			accessModes: ['personal'],
			requestedKeys: ['appointments.edit', 'appointments.view'],
			extensions: [
				{ handle: 'add-note', target: 'order.details.action', title: 'Add note', path: '/note', size: 'large' },
			],
			webhooks: null,
		});
	});

	it('keeps a large extension the same through pull and deploy', async () => {
		const extension = { handle: 'n', target: 'order.details.action', title: 'N', path: '/n', size: 'large' };
		const app = await linked({ extensions: [extension] });

		expect(session.computer.read(FILE)).toContain('size = "large"');
		expect((await runJson(['deploy'], NO_TERMINAL)).json).toMatchObject({ status: 'no_changes' });
		expect(app.config.extensions).toEqual([extension]);
	});

	describe('with a person', () => {
		const answering = async (question: RegExp, answer: string, args: string[] = [], options: RunOptions = {}) => {
			const started = session.computer.start(['app', 'deploy', ...args], options);
			await started.waitFor(question);
			started.type(answer);

			return { exitCode: await started.exitCode, stdout: started.stdout, stderr: started.stderr };
		};

		it('asks y or n for changes', async () => {
			const app = await linked();
			rename();

			const no = await answering(PLAIN_QUESTION, 'n');
			expect(no).toMatchObject({ exitCode: 1, stdout: '' });
			expect(no.stderr).toContain('Nothing was changed.');
			expect(app.currentVersion).toBe(12);

			const yes = await answering(PLAIN_QUESTION, 'y', ['--message', 'Shorter name']);
			expect(yes).toMatchObject({ exitCode: 0, stdout: 'Deployed. New Name is at version 13 now.\n' });
			expect(current(app)).toMatchObject({ number: 13, message: 'Shorter name', commit: null });
		});

		it.each(['y', 'meeting-note', ''])('changes nothing when "%s" is typed instead of the handle', async (answer) => {
			const app = await linked();
			dropPermission();
			const refused = await answering(HANDLE_QUESTION, answer);

			expect(refused.exitCode).toBe(1);
			expect(refused.stderr).toContain('This removes 1 thing.');
			expect(session.opencals.requestsTo(deployRoute(app))).toEqual([]);
		});

		it('takes the typed handle, and answers --json with one document', async () => {
			const app = await linked();
			dropPermission();
			const done = await answering(HANDLE_QUESTION, 'meeting-notes', ['--json']);

			expect(done.exitCode).toBe(0);
			expect(JSON.parse(done.stdout)).toMatchObject({ status: 'deployed', comparison: { removals: 1 } });
			expect(app.config.requestedKeys).toEqual(['appointments.view']);
		});

		it('changes nothing after Ctrl+C at the question', async () => {
			const app = await linked();
			rename();
			const started = session.computer.start(['app', 'deploy']);
			await started.waitFor(PLAIN_QUESTION);
			started.interrupt();

			expect(await started.exitCode).not.toBe(0);
			expect(app.currentVersion).toBe(12);
		});

		it('shows the new comparison and asks again when the app changed in between', async () => {
			const app = await linked();
			rename();
			const started = session.computer.start(['app', 'deploy']);
			await started.waitFor(PLAIN_QUESTION);
			session.opencals.apps.change(app, { name: 'From Dashboard', description: 'Other text' });
			started.type('y');
			await started.waitFor(/The app was changed in the meantime[^]+version 13[^]+Undo the changes made in the dashboard\?/);
			expect(app.name).toBe('From Dashboard');
			started.type('y');
			await started.waitFor(/Undo the changes made[^]+Apply these changes\?/);
			started.type('y');

			expect(await started.exitCode).toBe(0);
			expect(started.stderr).toContain('From Dashboard → New Name');
			expect(started.stderr).toContain('version 13  2026-11-01  Anna Example  name, description');
			expect(app).toMatchObject({ name: 'New Name', currentVersion: 14 });
		});

		it('asks again even when options answered the first comparison', async () => {
			const app = await linked();
			rename();
			session.opencals.before(deployRoute(app), () =>
				session.opencals.apps.change(app, { requestedKeys: ['appointments.view', 'customers.view', 'orders.view'] }),
			);
			const args = ['--allow-deletes', '--overwrite-dashboard-edits'];
			const again = await answering(/Undo the changes made in the dashboard\?/, 'n', args);

			expect(again.exitCode).toBe(1);
			expect(app).toMatchObject({ name: 'Meeting Notes', currentVersion: 13 });
		});

		it.skipIf(!hasPython)('works in a real terminal, with colors when they are asked for', async () => {
			const app = await linked();
			dropPermission();
			const done = await answering(HANDLE_QUESTION, 'meeting-notes', [], {
				hasRealTerminal: true,
				environment: { FORCE_COLOR: '1' },
			});

			expect(done.stdout).toMatch(/\u001b\[31m {2}- permission +customers\.view[^\n]+\u001b\[39m/);
			expect(done.stdout).toContain('Deployed. Meeting Notes is at version 13 now.');
			expect(done.exitCode).toBe(0);
			expect(app.currentVersion).toBe(13);
		});
	});

	describe('without a terminal', () => {
		it('names exactly the missing options, and passes with them', async () => {
			const app = await linked();
			rename();
			session.opencals.apps.change(app, { name: 'From Dashboard' });
			const refused = await runJson(['deploy'], tokenFor(app));
			expect(refused).toMatchObject({ exitCode: 3, json: { error: { code: 'confirmation_needed' } } });
			expect(refused.stderr).toContain('version 13  2026-11-01  Anna Example  name');
			expect(refused.stderr).toContain('add --overwrite-dashboard-edits --allow-updates.');

			dropPermission();
			const args = ['deploy', '--allow-updates'];
			expect((await run(args, tokenFor(app))).stderr).toContain('add --overwrite-dashboard-edits --allow-deletes.');
			expect(app.currentVersion).toBe(13);

			const all = ['deploy', '--allow-deletes', '--overwrite-dashboard-edits'];
			expect((await run(all, tokenFor(app))).exitCode).toBe(0);
			expect(current(app)).toMatchObject({ number: 14, source: 'ci' });
		});

		it('doesn’t ask on --no-input either', async () => {
			await linked();
			rename();

			expect((await run(['deploy', '--no-input'])).exitCode).toBe(3);
		});

		it('sends the commit that CI runs for, and nothing else from there', async () => {
			const app = await linked();
			const { environment, ...options } = tokenFor(app);
			const deployWith = (variables: Record<string, string>) =>
				run(['deploy', '--allow-updates'], { ...options, environment: { ...environment, ...variables } });
			const commit = '0a1b2c3d'.repeat(5);

			rename('One');
			await deployWith({ GITHUB_SHA: 'not a commit', CI_COMMIT_SHA: commit });
			expect(current(app)).toMatchObject({ number: 13, commit });
			edit('"One"', '"Two"');
			await deployWith({ GITHUB_SHA: `odt_${'x'.repeat(43)}` });
			expect(current(app)).toMatchObject({ number: 14, commit: null });
		});

		it('stops when the app changed in between', async () => {
			const app = await linked();
			rename();
			session.opencals.before(deployRoute(app), () => session.opencals.apps.change(app, { description: 'Other' }));
			const { exitCode, json } = await runJson(['deploy', '--allow-deletes'], NO_TERMINAL);

			expect(exitCode).toBe(1);
			expect(json).toMatchObject({
				error: { code: 'config_changed', message: expect.stringContaining('nothing was applied') },
			});
			expect(app).toMatchObject({ name: 'Meeting Notes', currentVersion: 13 });
		});

		it('is safe to run again after a lost answer', async () => {
			const app = await linked();
			rename();
			session.opencals.loseAnswerTo(deployRoute(app));
			const lost = await runJson(['deploy', '--allow-updates'], NO_TERMINAL);

			expect(lost).toMatchObject({ exitCode: 1, json: { error: { code: 'no_connection' } } });
			expect(lost.stderr).toContain('may have been applied all the same. Running opencals app deploy again is safe');
			expect(app.currentVersion).toBe(13);
			expect((await runJson(['deploy'], NO_TERMINAL)).json).toMatchObject({ status: 'no_changes', version: null });
			expect(app.currentVersion).toBe(13);
		});

		it.each([
			[502, 'may have been applied'],
			[429, 'Too many requests'],
			[409, 'suspended'],
		])('explains a %i', async (status, message) => {
			const app = await linked();
			rename();
			const body = status === 409 ? { code: 'ORGANIZATION_SUSPENDED', message: 'x' } : undefined;
			session.opencals.planAnswer(deployRoute(app), { status, body });
			const { exitCode, stderr } = await run(['deploy', '--allow-updates'], NO_TERMINAL);

			expect(exitCode).toBe(1);
			expect(stderr).toContain(message);
			expect(stderr.includes('may have been applied')).toBe(status === 502);
		});
	});

	it('stops at a rule of Opencals, whatever the options', async () => {
		const app = await linked({}, { installCount: 501 });
		dropPermission();
		const args = ['deploy', '--allow-deletes', '--overwrite-dashboard-edits'];
		const { exitCode, json } = await runJson(args, NO_TERMINAL);

		expect(exitCode).toBe(1);
		expect(json).toMatchObject({
			error: { code: 'changes_blocked', message: expect.stringContaining('access.permissions: A deploy can take') },
		});
		expect(session.opencals.requestsTo(deployRoute(app))).toEqual([]);
	});

	it('shows a refusal of the file with the file’s keys', async () => {
		const app = await linked();
		const errors = [{ property: 'config.redirectUrls', messages: ['is wrong'] }];
		session.opencals.planAnswer(previewRoute(app), { status: 400, body: { errors } });
		const { exitCode, stderr } = await run(['deploy']);

		expect(exitCode).toBe(2);
		expect(stderr).toContain('  redirect_urls: is wrong');
	});

	it.each([
		[['--message', 'x'.repeat(201)], 'at most 200'],
		[['--message', `odt_${'x'.repeat(43)}`], 'holds a secret'],
		[['extra'], 'doesn\'t take "extra"'],
	])('refuses %j before any request', async (args, message) => {
		await linked();
		session.opencals.requests.length = 0;
		const { exitCode, stderr } = await run(['deploy', ...args]);

		expect(exitCode).toBe(2);
		expect(stderr).toContain(message);
		expect(session.opencals.requests).toEqual([]);
	});

	describe('and what others did', () => {
		const deployFromCi = (app: FakeApp, ...args: string[]) => run(['deploy', '--allow-deletes', ...args], tokenFor(app));

		it('passes after the dashboard edit was pulled', async () => {
			const app = await linked();
			session.opencals.apps.change(app, { name: 'From Dashboard' });
			const pull = session.computer.start(['app', 'pull']);
			await pull.waitFor(/Replace/);
			pull.type('y');
			await pull.exitCode;
			edit('"From Dashboard"', '"From File"');

			expect((await deployFromCi(app)).exitCode).toBe(0);
			expect(app.name).toBe('From File');
		});

		it('stops in CI after a rollback, so the bad file doesn’t come back', async () => {
			const app = await linked();
			rename('Bad');
			await deployFromCi(app);
			expect((await run(['rollback', '12', '--allow-updates'], NO_TERMINAL)).exitCode).toBe(0);
			const stopped = await deployFromCi(app);

			expect(stopped.exitCode).toBe(3);
			expect(stopped.stderr).toContain('--overwrite-dashboard-edits');
			expect(app.name).toBe('Meeting Notes');
		});

		it('sees no dashboard edits in what app dev left', async () => {
			const app = await linked();
			app.config.appUrl = 'https://closed-tunnel.example.com';
			const { exitCode, stderr } = await run(['deploy', '--allow-updates'], NO_TERMINAL);

			expect(exitCode).toBe(0);
			expect(stderr).not.toContain('Changed outside this file');
			expect(app.versions.slice(-2)).toMatchObject([
				{ number: 13, source: 'unrecorded' },
				{ number: 14, source: 'cli' },
			]);
			expect(app.config.appUrl).toBe('https://my-app.example.com');
		});
	});
});

describe('settings that app dev left', () => {
	it('are named by pull before it asks', async () => {
		const app = await linked();
		expect((await run(['pull'])).stderr).toBe('');
		app.config.appUrl = 'https://closed-tunnel.example.com';
		const before = session.computer.read(FILE);
		const { exitCode, stderr } = await run(['pull'], NO_TERMINAL);

		expect(exitCode).toBe(3);
		expect(stderr).toMatch(/^Meeting Notes runs settings that no version has, such as a tunnel address/);
		expect(stderr).toContain('run opencals app deploy instead');
		expect(session.computer.read(FILE)).toBe(before);
	});

	it('are named by link', async () => {
		const app = session.opencals.apps.add();
		app.config.appUrl = 'https://closed-tunnel.example.com';
		await session.computer.signIn();
		const { exitCode, stderr } = await run(['link', '--client-id', app.clientId]);

		expect(exitCode).toBe(0);
		expect(stderr).toContain('Check url before you use them.');
	});

	it('are not suspected in an app that has no versions', async () => {
		const app = session.opencals.apps.add({ currentVersion: null });
		await session.computer.signIn();

		for (const args of [['link', '--client-id', app.clientId], ['pull']]) {
			expect(await run(args, NO_TERMINAL)).toMatchObject({ exitCode: 0, stderr: '' });
		}
	});
});

describe('opencals app versions', () => {
	it('lists them with who, when, from where and why', async () => {
		const app = await linked({}, { currentVersion: 1 });
		rename();
		await run(['deploy', '--allow-updates', '--message', 'Shorter'], tokenFor(app));
		session.opencals.apps.change(app, { description: 'x' });
		saveVersion(app, { source: 'dashboard', authorName: null, restoredFrom: 2, message: 'Undo' });
		saveVersion(app, { source: 'unrecorded' });
		const { exitCode, stdout } = await run(['versions']);

		expect(exitCode).toBe(0);
		expect(stdout.split('\n')).toEqual([
			'    Version  Date (UTC)        Who                   From        Message',
			'  * 5        2026-11-01 14:30  -                     found live',
			'    4        2026-11-01 13:30  someone who has left  dashboard   back to version 2: Undo',
			'    3        2026-11-01 12:30  Anna Example          dashboard',
			'    2        2026-11-01 11:30  CI                    CI          Shorter',
			'    1        2026-11-01 10:30  Anna Example          CLI',
			'',
			'* is live now.',
			'',
		]);
	});

	it('reads as many pages as the limit needs', async () => {
		const app = await linked({}, { currentVersion: 45 });
		const numbersOf = (json: Record<string, any>) => (json.versions as { number: number }[]).map(({ number }) => number);
		const all = Array.from({ length: 45 }, (_, index) => 45 - index);

		const first = (await runJson(['versions'], tokenFor(app))).json;
		expect([numbersOf(first), first.hasMore]).toEqual([all.slice(0, 20), true]);
		const some = (await runJson(['versions', '--limit', '25'])).json;
		expect([numbersOf(some), some.hasMore]).toEqual([all.slice(0, 25), true]);
		const every = (await runJson(['versions', '--limit', '45'])).json;
		expect([numbersOf(every), every.hasMore]).toEqual([all, false]);
		expect((await run(['versions', '--limit', '3'])).stdout).toContain('To list more, add --limit <n>.');
	});

	it('says so when none is live, or there are none', async () => {
		const app = await linked();
		app.config.appUrl = 'https://closed-tunnel.example.com';
		const { stdout } = await run(['versions']);
		expect(stdout).toContain('None is live now: Meeting Notes runs settings that no version has');
		expect(stdout).not.toContain('*');

		app.versions.length = 0;
		expect((await run(['versions'])).stdout).toBe('Meeting Notes has no versions yet. The first change makes one.\n');
	});

	it('shows a hostile name and message as text on their line', async () => {
		const app = await linked({}, { currentVersion: 1 });
		const token = `odc_${'x'.repeat(43)}`;
		const authorName = `Eve\u001b[2J\n  * 99  \u202e${'x'.repeat(300)}`;
		saveVersion(app, { source: 'dashboard', authorName, message: `a\r\nb\u0007 ${token}` });
		const { stdout } = await run(['versions']);

		expect(stdout).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u202e]/);
		expect(stdout.split('\n')).toHaveLength(6);
		expect(stdout).toContain('a b [hidden]');
		const { json } = await runJson(['versions']);
		expect(JSON.stringify(json)).not.toContain(token);
	});

	it.each(['0', '-1', '1.5', 'x', '1001'])('refuses --limit=%s', async (limit) => {
		await linked();

		expect((await run(['versions', `--limit=${limit}`])).exitCode).toBe(2);
	});
});

describe('opencals app rollback', () => {
	/** Version 13 dropped `customers.view` and took a new name. */
	const changed = async () => {
		const app = await linked();
		session.opencals.apps.change(app, { name: 'New Name', requestedKeys: ['appointments.view'] });

		return app;
	};

	it('shows what comes back, and makes a new version like the old one', async () => {
		const app = await changed();
		const { exitCode, stdout, stderr } = await run(['rollback', '12', '--allow-updates'], NO_TERMINAL);

		expect(exitCode).toBe(0);
		expect(stderr).toContain('+ permission  customers.view            14 stores must approve it before the app gets it');
		expect(stderr).toContain('add --keep-permissions');
		expect(stdout).toContain('has the settings of version 12 again, as version 14.');
		expect(stdout).toContain(`${FILE} still has the newer ones. To bring it up to date, run opencals app pull.`);
		expect(current(app)).toMatchObject({ number: 14, restoredFrom: 12 });
		expect(app.config).toEqual(app.versions[11]?.config);
	});

	it('can leave the permissions alone', async () => {
		const app = await changed();
		const args = ['rollback', '12', '--keep-permissions', '--allow-updates'];
		const { json, stderr } = await runJson(args, NO_TERMINAL);

		expect(json).toMatchObject({ status: 'rolled_back', restoredFrom: 12, version: { number: 14 } });
		expect(stderr).not.toContain('permission');
		expect(app).toMatchObject({ name: 'Meeting Notes', config: { requestedKeys: ['appointments.view'] } });
	});

	it('says that stores keep a removed access mode', async () => {
		const app = await linked();
		session.opencals.apps.change(app, { accessModes: ['personal', 'store'] });
		const { exitCode, stderr } = await run(['rollback', '12'], NO_TERMINAL);

		expect(exitCode).toBe(3);
		expect(stderr).toContain("14 stores with it keep it, new installs don't get it");
		expect(stderr).toContain('add --allow-deletes.');
		expect(current(app)?.number).toBe(13);
	});

	it('asks for the handle before it removes something, and again when the app changed in between', async () => {
		const app = await linked();
		session.opencals.apps.change(app, { requestedKeys: ['appointments.view', 'customers.view', 'orders.view'] });
		const started = session.computer.start(['app', 'rollback', '12']);
		await started.waitFor(HANDLE_QUESTION);
		session.opencals.apps.change(app, { name: 'In Between' });
		started.type('meeting-notes');
		await started.waitFor(/The app was changed in the meantime[^]+to continue:/);
		started.type('meeting-notes');

		expect(await started.exitCode).toBe(0);
		expect(app).toMatchObject({ name: 'Meeting Notes', currentVersion: 15 });
	});

	it('names a permission that no longer exists and is left out', async () => {
		const app = await linked();
		app.versions[4]?.config.requestedKeys.push('retired.view');
		session.opencals.apps.change(app, { name: 'New Name' });
		const { exitCode, stderr } = await run(['rollback', '5', '--allow-updates'], NO_TERMINAL);

		expect(exitCode).toBe(0);
		expect(stderr).toContain('Left as it is:\n  retired.view');
	});

	it('works with a file that has problems, as long as it names the app', async () => {
		const app = await changed();
		edit('embedded = true', 'embeded = true');

		expect((await run(['rollback', '12', '--allow-updates'], NO_TERMINAL)).exitCode).toBe(0);
		expect(app.name).toBe('Meeting Notes');
	});

	it('is done when the settings are the same, and says when there is no such version', async () => {
		const app = await linked();
		expect((await runJson(['rollback', '3'])).json).toMatchObject({ status: 'no_changes', version: null });
		const missing = await runJson(['rollback', '99']);

		expect(missing).toMatchObject({ exitCode: 1, json: { error: { code: 'version_not_found' } } });
		expect(missing.stderr).toContain('Meeting Notes has no version 99.');
		expect(app.currentVersion).toBe(12);
	});

	it('refuses a deploy token before any request', async () => {
		const app = await linked();
		session.opencals.requests.length = 0;
		const { exitCode, json } = await runJson(['rollback', '3'], tokenFor(app));

		expect(exitCode).toBe(1);
		expect(json).toMatchObject({ error: { code: 'login_required' } });
		expect(session.opencals.requests).toEqual([]);
	});

	it.each([[], ['0'], ['1.5'], ['v3'], ['99999999999'], ['3', '4']])('refuses %j as wrong usage', async (...numbers) => {
		await linked();

		expect((await run(['rollback', ...numbers.filter(Boolean)])).exitCode).toBe(2);
	});
});

describe('a deploy token of another app', () => {
	it.each([['diff'], ['deploy'], ['versions']])('is refused by %s', async (command) => {
		await linked();
		const other = session.opencals.apps.add({ name: 'Other' });
		const { exitCode, json } = await runJson([command], tokenFor(other));

		expect(exitCode).toBe(1);
		expect(json).toMatchObject({ error: { code: 'app_not_found' } });
	});
});
