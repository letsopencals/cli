import { describe, expect, it } from 'vitest';
import { CLI_VERSION } from '../../src/core/version';
import { useTestSession } from './session';

const INVALID_TOKEN = 'odt_not-a-real-token';

describe('opencals whoami', () => {
	const session = useTestSession();

	it('says who is signed in', async () => {
		const { computer, opencals } = session;
		await computer.signIn();

		const run = await computer.run(['whoami']);
		expect(await run.exitCode).toBe(0);
		expect(run.stdout).toMatch(
			/Organization +Example Studio\n +Person +anna@example\.com\n +Using +the login saved in /,
		);
		expect(run.stdout).toMatch(/Valid until +2030-01-31\n$/);

		expect((await computer.run(['whoami', '--json'])).json).toMatchObject({
			server: opencals.origin,
			source: 'login',
			kind: 'cli',
			organization: { name: 'Example Studio', status: 'active' },
			user: { email: 'anna@example.com' },
			app: null,
		});
	});

	it('prefers OPENCALS_DEPLOY_TOKEN, and says so', async () => {
		const { computer, opencals } = session;
		await computer.signIn();
		const environment = { OPENCALS_DEPLOY_TOKEN: opencals.addLogin({ kind: 'deploy', status: 'suspended' }) };

		const run = await computer.run(['whoami'], { environment });
		expect(run.stdout).toMatch(
			/Example Studio \(suspended\)\n +App +Meeting Notes\n +Using +OPENCALS_DEPLOY_TOKEN\n/,
		);
		expect((await computer.run(['whoami', '--json'], { environment })).json).toMatchObject({
			source: 'environment',
			savedIn: null,
			kind: 'deploy',
			user: null,
			app: { name: 'Meeting Notes' },
		});
	});

	it('works in CI without starting any program', async () => {
		const { computer, opencals } = session;
		const environment = { OPENCALS_DEPLOY_TOKEN: opencals.addLogin({ kind: 'deploy' }) };
		const run = await computer.run(['whoami', '--no-input'], { environment, hasTerminal: false });

		expect(await run.exitCode).toBe(0);
		expect(computer.startedPrograms).toEqual([]);
	});

	it.each(['json', 'text'])('fails when nobody is signed in (%s)', async (format) => {
		const run = await session.computer.run(['whoami', ...(format === 'json' ? ['--json'] : [])]);

		expect(await run.exitCode).toBe(1);
		expect(run.stderr).toContain('Run opencals login, or set OPENCALS_DEPLOY_TOKEN in CI.');
		if (format === 'json') expect(run.json).toMatchObject({ error: { code: 'not_signed_in' } });
		else expect(run.stdout).toBe('');
	});

	it('refuses a deploy token that isn’t one, without sending or printing it', async () => {
		const run = await session.computer.run(['whoami'], { environment: { OPENCALS_DEPLOY_TOKEN: INVALID_TOKEN } });

		expect(await run.exitCode).toBe(1);
		expect(run.stderr).toContain('A deploy token starts with "odt_"');
		expect(run.stderr).not.toContain('not-a-real-token');
		expect(session.opencals.requests).toEqual([]);
	});

	const ORGANIZATION_SUSPENDED = { code: 'ORGANIZATION_SUSPENDED', message: 'Organization is suspended' };

	it.each([
		[401, { code: 'invalid_developer_token' }, 'Your login to http\\S+ has ended. Run opencals login'],
		[403, { code: 'not_allowed', message: 'Owners only' }, "You aren't allowed to do this: Owners only"],
		[404, undefined, 'refused the request \\(404\\)'],
		[409, { code: 'conflict', message: 'Changed meanwhile' }, "couldn't do this: Changed meanwhile"],
		[409, ORGANIZATION_SUSPENDED, 'The organization is suspended'],
		[426, { code: 'cli_update_required' }, 'too old .+ npm install -g @opencals/cli@latest'],
		[429, { code: 'rate_limited' }, 'Too many requests. Wait a minute and try again.'],
		[500, { message: 'secret internals' }, 'has a problem right now \\(500\\). Try again in a few minutes.'],
		[302, undefined, "doesn't follow redirects"],
	])('explains a %i %j', async (status, body, message) => {
		const { computer, opencals } = session;
		await computer.signIn();
		opencals.planAnswer('GET /cli/me', { status, body });
		const run = await computer.run(['whoami', '--json']);

		expect(await run.exitCode).toBe(1);
		expect(run.stderr).toMatch(new RegExp(message));
		expect(run.stderr).not.toContain('secret internals');
		expect(run.json).toMatchObject({ error: { code: body && 'code' in body ? body.code : `http_${status}` } });
	});

	it('explains a refused deploy token', async () => {
		const run = await session.computer.run(['whoami'], {
			environment: { OPENCALS_DEPLOY_TOKEN: `odt_${'x'.repeat(43)}` },
		});

		expect(run.stderr).toContain('The token in OPENCALS_DEPLOY_TOKEN was refused. It has expired or was removed.');
	});

	it('hides secrets and escape codes in the server’s own message', async () => {
		const { computer, opencals } = session;
		await computer.signIn();
		const [token] = [...opencals.logins.keys()];
		opencals.planAnswer('GET /cli/me', {
			status: 403,
			body: { code: 'a\u001b[31m', message: `\u001b[2J${token}` },
		});
		const run = await computer.run(['whoami', '--json']);

		expect(run.json).toEqual({ error: { code: 'a', message: "You aren't allowed to do this: [hidden]" } });
	});

	describe('after a 429 with Retry-After', () => {
		const tooMany = (seconds: number) => ({ status: 429, headers: { 'retry-after': String(seconds) } });

		it('waits and reads once more', async () => {
			const { computer, opencals } = session;
			await computer.signIn();
			opencals.planAnswer('GET /cli/me', tooMany(1));
			const run = await computer.run(['whoami', '--json']);

			expect(await run.exitCode).toBe(0);
			expect(run.stderr).toContain('Trying again in 1 second.');
			expect(run.json).toMatchObject({ kind: 'cli' });
		});

		it('gives up after the second one, and doesn’t wait longer than a minute', async () => {
			const { computer, opencals } = session;
			await computer.signIn();
			opencals.planAnswer('GET /cli/me', tooMany(1));
			opencals.planAnswer('GET /cli/me', tooMany(7));
			expect((await computer.run(['whoami'])).stderr).toContain(
				'Too many requests. Wait 7 seconds and try again.',
			);
			expect(opencals.requestsTo('GET /cli/me')).toHaveLength(2);

			opencals.planAnswer('GET /cli/me', tooMany(3600));
			expect((await computer.run(['whoami'])).stderr).toContain('Wait 3600 seconds');
		});

		it('doesn’t repeat a change', async () => {
			const { computer, opencals } = session;
			await computer.signIn();
			opencals.planAnswer('DELETE /cli/token', tooMany(1));

			expect(await (await computer.run(['logout'])).exitCode).toBe(1);
			expect(opencals.requestsTo('DELETE /cli/token')).toHaveLength(1);
		});
	});

	it('explains that there is no connection', async () => {
		const { computer, opencals } = session;
		await computer.signIn();
		await opencals.stop();
		const run = await computer.run(['whoami', '--json']);

		expect(await run.exitCode).toBe(1);
		expect(run.stderr).toMatch(/Can't reach http\S+ \(ECONNREFUSED\)\. Check your internet connection/);
		expect(run.json).toMatchObject({ error: { code: 'no_connection' } });
	});

	it('doesn’t wait forever for an answer', async () => {
		const { computer, opencals } = session;
		const environment = { OPENCALS_DEPLOY_TOKEN: opencals.addLogin({ kind: 'deploy' }) };
		opencals.planAnswer('GET /cli/me', { status: 200, hangs: true });
		const run = await computer.run(['whoami', '--json'], { environment, hasFastTimers: true });

		expect(run.json).toMatchObject({ error: { code: 'timeout' } });
	});

	it('doesn’t wait forever for the keychain', async () => {
		const run = await session.computer.run(['whoami', '--json'], {
			platform: 'darwin',
			keychain: 'hangs',
			hasFastTimers: true,
		});

		expect(run.json).toMatchObject({ error: { code: 'keychain_unavailable' } });
	});

	it.each([undefined, 'text', {}, { kind: 'other' }, { kind: 'cli', organization: { id: 1 } }])(
		'explains an answer it doesn’t understand: %j',
		async (body) => {
			const { computer, opencals } = session;
			await computer.signIn();
			opencals.planAnswer('GET /cli/me', { status: 200, body });

			expect((await computer.run(['whoami', '--json'])).json).toMatchObject({
				error: { code: 'unexpected_answer' },
			});
		},
	);
});

describe('opencals logout', () => {
	const session = useTestSession();

	it('ends the login on the server and deletes it here', async () => {
		const { computer, opencals } = session;
		await computer.signIn();
		const run = await computer.run(['logout', '--json']);

		expect(await run.exitCode).toBe(0);
		expect(run.json).toEqual({ server: opencals.origin, status: 'signed_out' });
		expect(opencals.logins.size).toBe(0);
		expect(computer.keychainItems).toEqual({});
	});

	it('is done when nobody is signed in', async () => {
		const run = await session.computer.run(['logout', '--json']);

		expect(await run.exitCode).toBe(0);
		expect(run.json).toMatchObject({ status: 'not_signed_in' });
	});

	it('deletes a login that the server ended already', async () => {
		const { computer, opencals } = session;
		await computer.signIn();
		opencals.logins.clear();

		expect(await (await computer.run(['logout'])).exitCode).toBe(0);
		expect(await (await computer.run(['whoami'])).exitCode).toBe(1);
		expect(opencals.requestsTo('GET /cli/me')).toEqual([]);
	});

	it('keeps the login when the server can’t end it', async () => {
		const { computer, opencals } = session;
		await computer.signIn();
		opencals.planAnswer('DELETE /cli/token', { status: 503 });
		const run = await computer.run(['logout']);

		expect(await run.exitCode).toBe(1);
		expect(run.stderr).toContain('You are still signed in.');
		expect(await (await computer.run(['whoami'])).exitCode).toBe(0);
	});

	it('never ends the token in OPENCALS_DEPLOY_TOKEN, and says so', async () => {
		const { computer, opencals } = session;
		await computer.signIn();
		const deployToken = opencals.addLogin({ kind: 'deploy' });
		const environment = { OPENCALS_DEPLOY_TOKEN: deployToken };

		for (const status of ['signed_out', 'not_signed_in']) {
			const run = await computer.run(['logout', '--json'], { environment });

			expect(run.json).toMatchObject({ status });
			expect(run.stderr).toContain('OPENCALS_DEPLOY_TOKEN is set and stays valid');
		}
		expect([...opencals.logins.keys()]).toEqual([deployToken]);
	});
});

describe('opencals', () => {
	const session = useTestSession();

	it.each([['--help'], ['login', '--help'], ['logout', '--help'], ['whoami', '--help'], ['--version'], []])(
		'%j prints text, or one JSON document',
		async (...args) => {
			const given = args.filter(Boolean);
			const [text, json] = [await session.computer.run(given), await session.computer.run([...given, '--json'])];

			expect(await text.exitCode).toBe(0);
			expect(text.stdout.startsWith(given[0] === '--version' ? `${CLI_VERSION}\n` : 'Usage: opencals ')).toBe(
				true,
			);
			expect(Object.keys(json.json)).toEqual([given[0] === '--version' ? 'version' : 'help']);
			expect(json.stderr).toBe('');
		},
	);

	it.each([[['deploy']], [['login', '--port']], [['whoami', '--server', 'http://api.example.com']]])(
		'answers wrong usage %j with 2',
		async (args) => {
			const run = await session.computer.run([...args, '--json']);

			expect(await run.exitCode).toBe(2);
			expect(run.json).toMatchObject({ error: { code: 'wrong_usage' } });
		},
	);

	it('doesn’t print a token given by mistake', async () => {
		const token = session.opencals.addLogin();

		expect(await (await session.computer.run(['whoami', token])).exitCode).toBe(2);
		expect(await (await session.computer.run(['login', '--server', `https://${token}@example.com`])).exitCode).toBe(
			2,
		);
	});
});
