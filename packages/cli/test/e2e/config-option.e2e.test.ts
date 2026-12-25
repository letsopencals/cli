import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CliRun, RunOptions } from '../support/cli-run';
import type { FakeApp } from '../support/fake-apps';
import { freePort } from '../support/free-port';
import { endAll } from '../support/processes';
import { useTestSession } from './session';

const FILE = 'opencals.app.local.toml';
const SERVER = fileURLToPath(new URL('../support/fake-dev-server.mjs', import.meta.url));
const NO_TERMINAL = { hasTerminal: false };

describe('commands named for another run, with --config local', () => {
	const session = useTestSession();
	let app: FakeApp;

	beforeEach(async () => {
		await session.computer.signIn();
	});
	afterEach(() => endAll(session.computer.folder));

	const run = (args: string[], options?: RunOptions) =>
		session.computer.run(['app', ...args, '--config', 'local'], options);
	const link = async () => {
		app = session.opencals.apps.add();
		await run(['link', '--client-id', app.clientId]);
	};
	const edit = (from: string | RegExp, to: string) =>
		session.computer.write(FILE, session.computer.read(FILE).replace(from, to));

	/** Every `opencals app …` in what was printed. Each has to work as it stands there. */
	const expectNamed = ({ stdout, stderr }: CliRun, ...commands: string[]) => {
		const printed = stdout + stderr;
		const named = [...printed.matchAll(/opencals app (.*?) --config local/g)].map(([, words]) => words);
		expect(named).toEqual(commands);
		expect(printed.match(/opencals app /g)).toHaveLength(commands.length);
	};

	it('before there is a file', async () => {
		expectNamed(await run(['diff']), 'link');
		expectNamed(await run(['link']), 'init');
		session.computer.write('notes.txt', '');
		expectNamed(await run(['init', '.', '--name', 'Notes']), 'init <dir>', 'link');
		expectNamed(await run(['init', 'notes', '--name', 'Notes']), 'dev');
	});

	it('after an app was created without its settings', async () => {
		const answer = { clientSecret: 'made-up-client-secret', webhookSecret: 'made-up-webhook-secret' };
		for (const secret of Object.values(answer)) session.opencals.secrets.add(secret);
		const { config, ...rest } = session.opencals.apps.add();
		const created = { ...rest, clientId: null, fingerprint: 'x', config };
		session.opencals.planAnswer('POST /cli/apps', { status: 201, body: { app: created, ...answer } });

		expectNamed(await run(['init', 'notes', '--name', 'Notes']), 'link --client-id null');
	});

	it('with the changes of a deploy', async () => {
		await link();
		edit('name = "Meeting Notes"', 'name = "New Name"');

		expectNamed(await run(['diff']), 'deploy');
		const started = session.computer.start(['app', 'deploy', '--config', 'local']);
		await started.waitFor(/Apply these changes/);
		started.type('n');
		await started.exitCode;
		expectNamed(started, 'deploy');
	});

	it('around versions', async () => {
		await link();
		session.opencals.apps.change(app, { name: 'New Name' });

		expectNamed(await run(['rollback', '12', '--allow-updates'], NO_TERMINAL), 'pull');
		expectNamed(await run(['rollback', '99']), 'versions');
		expectNamed(await run(['rollback', 'x']), 'versions');
		const token = session.opencals.addLogin({ kind: 'deploy', appId: app.id });
		expectNamed(await run(['rollback', '1'], { environment: { OPENCALS_DEPLOY_TOKEN: token } }), 'rollback');
	});

	it('about live settings that no version has', async () => {
		await link();
		app.config.appUrl = 'https://closed-tunnel.example.com';

		expectNamed(await run(['versions']), 'deploy');
		expectNamed(await run(['pull'], NO_TERMINAL), 'deploy');
	});

	it('about an app of another organization', async () => {
		await link();
		edit(app.clientId, 'oc_client_other');

		expectNamed(await run(['pull']), 'link');
	});

	it.skipIf(process.platform === 'win32')('while app dev runs and when it stops', async () => {
		await link();
		const port = await freePort();
		edit(/command = .*\nport = .*/, `command = 'node "${SERVER}"'\nport = ${port}`);
		const args = ['--tunnel-url', 'https://my-tunnel.example.com', '--no-input'];
		const started = session.computer.start(['app', 'dev', ...args, '--config', 'local']);
		await started.waitFor(/Press Ctrl\+C to stop/);
		edit(`port = ${port}`, 'port = 1');
		await started.waitFor(/A change under \[dev\]/);
		edit(app.clientId, 'oc_client_other');
		await started.waitFor(/names another app now/);
		started.interrupt();
		await started.exitCode;

		// What went to stdout, at the end, comes first here.
		expectNamed(started, 'dev', 'deploy', 'dev', 'dev');
	});
});
