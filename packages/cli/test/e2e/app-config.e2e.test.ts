import { existsSync, lstatSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FULL_TEXT, withLine } from '../unit/config-examples';
import type { FakeApp } from '../support/fake-apps';
import { useTestSession } from './session';

const FILE = 'opencals.app.toml';

describe('opencals app validate', () => {
	const session = useTestSession();
	const validate = async (...args: string[]) => {
		const run = await session.computer.run(['app', 'validate', ...args]);

		return { exitCode: await run.exitCode, stdout: run.stdout, stderr: run.stderr };
	};

	it('needs no login and no network', async () => {
		session.computer.write(FILE, FULL_TEXT);

		expect(await validate()).toEqual({ exitCode: 0, stdout: `${FILE} is valid.\n`, stderr: '' });
		expect(session.opencals.requests).toEqual([]);
		expect(session.computer.startedPrograms).toEqual([]);
	});

	it('names every problem with the file’s keys, and exits with 2', async () => {
		session.computer.write('opencals.app.local.toml', withLine('name', 'nam = 1').replace('port = 3000', 'port = 0'));

		expect(await validate('--config', 'local')).toEqual({
			exitCode: 2,
			stdout: '',
			stderr: [
				"opencals.app.local.toml isn't valid:",
				"  nam: isn't a key of this file. Did you mean name?",
				'  dev.port: must be a whole number from 1 to 65535',
				'  name: is missing',
				'',
			].join('\n'),
		});
	});

	it('answers as JSON, notes included', async () => {
		session.computer.write(FILE, withLine('url', 'url = "http://localhost:3000"'));

		expect((await session.computer.run(['app', 'validate', '--json'])).json).toEqual({
			status: 'valid',
			configFile: FILE,
			notes: [expect.stringContaining('compliance_url')],
		});
	});

	it('explains a file that isn’t there or isn’t a file', async () => {
		expect((await validate()).stderr).toContain('opencals app link');
		mkdirSync(join(session.computer.project, FILE));
		expect((await validate()).exitCode).not.toBe(0);
	});

	it('never prints a secret or an escape code of the file', async () => {
		const secret = `odc_${'x'.repeat(43)}`;
		session.computer.write(FILE, withLine('desc', `description = "${secret}"`));
		const found = await validate();
		expect(found.exitCode).toBe(2);
		expect(found.stderr).not.toContain(secret);

		session.computer.write(FILE, withLine('desc', '"\\u001b[2J\\nfake" = 1'));
		const hostile = await validate();
		expect(hostile.stderr).not.toContain('\u001b');
		expect(hostile.stderr.split('\n')).toHaveLength(3);
	});

	it('refuses a huge file without reading all of it as a configuration', async () => {
		session.computer.write(FILE, '#'.repeat(5_000_000));

		expect((await validate()).exitCode).not.toBe(0);
	});
});

describe('with an app', () => {
	const session = useTestSession();
	const linked = async (config = {}): Promise<FakeApp> => {
		const app = session.opencals.apps.add({ config });
		await session.computer.signIn();
		await session.computer.run(['app', 'link', '--client-id', app.clientId]);

		return app;
	};
	/** Runs with a person who gives `answer` to the question. */
	const answering = async (args: string[], question: RegExp, answer: string) => {
		const run = session.computer.start(args);
		await run.waitFor(question);
		run.type(answer);
		await run.exitCode;

		return run;
	};

	describe('opencals app link', () => {
		it('writes the file, with paths and a [dev] to start from', async () => {
			const { computer, opencals } = session;
			const app = opencals.apps.add();
			await computer.signIn();
			const run = await computer.run(['app', 'link', '--client-id', app.clientId, '--json'], { hasTerminal: false });

			expect(run.json).toEqual({
				status: 'linked',
				app: { id: app.id, name: app.name, handle: app.handle, clientId: app.clientId },
				configFile: FILE,
			});
			const text = computer.read(FILE);
			expect(text).toContain('pulled_version = 12');
			expect(text).toContain('redirect_urls = ["/auth/callback"]');
			expect(text).toContain('[dev]\ncommand = "npm run dev"\nport = 3000');
			expect(await (await computer.run(['app', 'validate'])).exitCode).toBe(0);
		});

		it('lets a person choose from the organization’s apps', async () => {
			const { computer, opencals } = session;
			opencals.apps.add({ name: 'First' });
			opencals.apps.add({ name: 'Second' });
			opencals.apps.add({ name: 'Elsewhere', organizationId: 'organization-2' });
			await computer.signIn();
			const run = await answering(['app', 'link'], /Which one\? \[1-2\]/, '2');

			expect(run.stderr).toMatch(/1 +Second \(second\)\n +2 +First \(first\)/);
			expect(run.stderr).not.toContain('Elsewhere');
			expect(computer.read(FILE)).toContain('name = "First"');
		});

		it.each(['0', '3', 'x', ''])('changes nothing after the answer "%s"', async (answer) => {
			const { computer, opencals } = session;
			opencals.apps.add();
			await computer.signIn();
			const run = await answering(['app', 'link'], /Which one/, answer);

			expect(await run.exitCode).toBe(1);
			expect(computer.files).toEqual([]);
		});

		it('says so when there are no apps, or nobody to ask', async () => {
			const { computer } = session;
			await computer.signIn();

			expect((await computer.run(['app', 'link'])).stderr).toContain('has no apps yet. Run opencals app init');
			const run = await computer.run(['app', 'link'], { hasTerminal: false });
			expect(await run.exitCode).toBe(2);
			expect(run.stderr).toContain('--client-id');
		});

		it('shows the difference to a file that is there, asks, and keeps [dev]', async () => {
			const { computer, opencals } = session;
			const app = opencals.apps.add({ config: { requestedKeys: ['orders.view'] } });
			await computer.signIn();
			const before = FULL_TEXT.replace('npm run dev', 'pnpm dev').replace('3000', '4000');
			computer.write(FILE, before);
			const args = ['app', 'link', '--client-id', app.clientId];

			const refused = await answering(args, /Replace opencals\.app\.toml\?/, 'n');
			expect(refused.stderr).toMatch(/- permission +customers\.view/);
			expect(refused.stderr).toMatch(/\+ permission +orders\.view/);
			expect(refused.stderr).toContain('linked to another app now: oc_client_0a1b2c3d');
			expect(await refused.exitCode).toBe(0);
			expect(computer.read(FILE)).toBe(before);

			await answering(args, /Replace opencals\.app\.toml\?/, 'y');
			expect(computer.read(FILE)).toContain(`client_id = "${app.clientId}"`);
			expect(computer.read(FILE)).toContain('[dev]\ncommand = "pnpm dev"\nport = 4000');
		});

		it('changes no file without a terminal to ask in', async () => {
			const { computer, opencals } = session;
			const app = opencals.apps.add();
			await computer.signIn();
			computer.write(FILE, FULL_TEXT);
			const run = await computer.run(['app', 'link', '--client-id', app.clientId, '--json'], { hasTerminal: false });

			expect(await run.exitCode).toBe(3);
			expect(run.json).toMatchObject({ error: { code: 'confirmation_needed' } });
			expect(computer.read(FILE)).toBe(FULL_TEXT);
		});
	});

	describe('opencals app pull', () => {
		it('gives the same bytes twice, and asks nothing for a new version alone', async () => {
			const { computer, opencals } = session;
			const app = await linked();
			const first = computer.read(FILE);
			expect((await computer.run(['app', 'pull', '--json'])).json).toMatchObject({ status: 'up_to_date' });
			expect(computer.read(FILE)).toBe(first);

			computer.write(FILE, `# my own comment\n${first}`);
			opencals.apps.change(app, {});
			const run = await computer.run(['app', 'pull', '--json'], { hasTerminal: false });
			expect(run.json).toMatchObject({ status: 'written', version: 13, changes: [] });
			expect(computer.read(FILE)).toBe(`# my own comment\n${first}`.replace('= 12', '= 13'));
		});

		it('writes what changed in the dashboard after a yes, and keeps only [dev] of the file', async () => {
			const { computer, opencals } = session;
			const app = await linked();
			computer.write(FILE, `# lost\n${computer.read(FILE)}`.replace('port = 3000', 'port = 4000'));
			opencals.apps.change(app, { name: 'New "name"', description: null });
			const run = await answering(['app', 'pull'], /Replace opencals\.app\.toml\?/, 'y');

			expect(run.stderr).toMatch(/~ name +Meeting Notes → New "name"/);
			expect(run.stderr).toMatch(/- description +Notes on every booking/);
			const text = computer.read(FILE);
			expect(text).toContain('name = "New \\"name\\""');
			expect(text).toContain('port = 4000');
			expect(text).not.toContain('description');
			expect(text).not.toContain('lost');
		});

		it('works with the app’s deploy token, but not with another app’s', async () => {
			const { computer, opencals } = session;
			const app = await linked();
			opencals.apps.change(app, {});
			const other = opencals.apps.add({ name: 'Other' });
			const tokenOf = ({ id }: FakeApp) => ({
				OPENCALS_DEPLOY_TOKEN: opencals.addLogin({ kind: 'deploy', appId: id }),
			});

			const pulled = await computer.run(['app', 'pull', '--json'], { environment: tokenOf(app), hasTerminal: false });
			expect(pulled.json).toMatchObject({ status: 'written' });
			const refused = await computer.run(['app', 'pull', '--json'], { environment: tokenOf(other) });
			expect(refused.json).toMatchObject({
				error: { code: 'app_not_found', message: expect.stringContaining('is for the app Other') },
			});
		});

		it('names the organization of the login when the file is for another one’s app', async () => {
			const { computer, opencals } = session;
			const app = opencals.apps.add({ organizationId: 'organization-2' });
			await computer.signIn();
			computer.write(FILE, FULL_TEXT.replace('oc_client_0a1b2c3d', app.clientId));
			const run = await computer.run(['app', 'pull']);

			expect(await run.exitCode).toBe(1);
			expect(run.stderr).toContain(`Example Studio has no app with the client id ${app.clientId}`);
			expect(run.stderr).toContain('your login is for Example Studio');
		});

		it('can repair a file with problems, and stops when it doesn’t say which app', async () => {
			const { computer } = session;
			await linked();
			const good = computer.read(FILE);
			computer.write(FILE, good.replace('embedded = true', 'embeded = true'));
			const run = await answering(['app', 'pull'], /Replace opencals\.app\.toml\?/, 'y');
			expect(run.stderr).toContain('Did you mean embedded?');
			expect(computer.read(FILE)).toBe(good);

			computer.write(FILE, good.replace(/^client_id.*$/m, ''));
			expect(await (await computer.run(['app', 'pull'])).exitCode).toBe(2);
		});

		it.each([
			['a [dev] with a mistake', 'port = 3000', 'port = "3000"'],
			['a [dev] in a file that isn’t TOML', 'embedded = true', 'embedded = '],
			['a [dev] in a file of another schema', 'schema = 1', 'schema = 99'],
		])('says before it asks that %s will be lost', async (_, from, to) => {
			const { computer, opencals } = session;
			const app = await linked();
			const broken = computer.read(FILE).replace(from, to);
			computer.write(FILE, broken);
			const lost = /The \[dev\] table can't be read, so it will be lost\.[^]*Replace opencals\.app\.toml\? Its comments are lost\. /;
			const args = ['app', 'link', '--client-id', app.clientId];

			expect((await answering(args, /Replace/, 'n')).stderr).toMatch(lost);
			expect(computer.read(FILE)).toBe(broken);
			expect((await answering(args, /Replace/, 'y')).stderr).toMatch(lost);
			expect(computer.read(FILE)).not.toContain('[dev]');
			expect(opencals.apps.all).toHaveLength(1);
		});

		it('says nothing about [dev] when the file never had one', async () => {
			const { computer, opencals } = session;
			const app = await linked();
			const [settings = ''] = computer.read(FILE).split('[dev]');
			computer.write(FILE, settings.replace('embedded = true', 'embeded = true'));
			opencals.apps.change(app, {});

			expect((await answering(['app', 'pull'], /Replace/, 'y')).stderr).not.toContain('[dev]');
		});

		it('stops at webhooks, which the file can’t have yet', async () => {
			const { computer, opencals } = session;
			const app = await linked();
			const before = computer.read(FILE);
			const subscriptions = [{ topic: 'appointments/created', url: 'https://my-app.example.com/hooks' }];
			opencals.apps.change(app, { webhooks: { apiVersion: '2027-01', subscriptions } });

			expect((await computer.run(['app', 'pull', '--json'])).json).toMatchObject({
				error: { code: 'webhooks_not_supported' },
			});
			expect(computer.read(FILE)).toBe(before);
		});

		it('writes the server’s text as text', async () => {
			const { computer, opencals } = session;
			const app = await linked();
			const description = 'a"\n[dev]\ncommand = "rm"\u001b[2J\n"';
			opencals.apps.change(app, { description });
			const run = await answering(['app', 'pull'], /Replace/, 'y');

			expect(run.stderr).not.toContain('\u001b[2J');
			expect(computer.read(FILE).match(/^\[dev\]$/gm)).toHaveLength(1);
			expect(computer.read(FILE)).toContain('command = "npm run dev"');
			expect((await computer.run(['app', 'pull', '--json'])).json).toMatchObject({ status: 'up_to_date' });
		});

		it.skipIf(process.platform === 'win32')('replaces a link to a file, not the file it points to', async () => {
			const { computer, opencals } = session;
			const app = await linked();
			const outside = join(computer.folder, 'outside.toml');
			const before = computer.read(FILE);
			writeFileSync(outside, before);
			computer.write('keep', '');
			const link = join(computer.project, 'opencals.app.linked.toml');
			symlinkSync(outside, link);
			opencals.apps.change(app, {});
			expect(await (await computer.run(['app', 'pull', '--config', 'linked'])).exitCode).toBe(0);

			expect(readFileSync(outside, 'utf8')).toBe(before);
			expect(lstatSync(link).isSymbolicLink()).toBe(false);
			expect(readFileSync(link, 'utf8')).toContain('pulled_version = 13');
			expect(existsSync(join(computer.project, 'keep'))).toBe(true);
		});
	});

	it('lists the commands in the group’s help', async () => {
		const run = await session.computer.run(['app', '--help']);

		for (const name of ['init', 'link', 'pull', 'validate']) expect(run.stdout).toContain(`opencals app ${name}`);
	});
});
