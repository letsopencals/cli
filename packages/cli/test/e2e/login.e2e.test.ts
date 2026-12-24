import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CLI_VERSION } from '../../src/core/version';
import { matchingCodeOf } from '../../src/login/sign-in-request';
import { approveInBrowser, callbackAddress, visit } from '../support/cli-run';
import { useTestSession } from './session';

const isWindows = process.platform === 'win32';

describe('opencals login', () => {
	const session = useTestSession();

	it('signs in with the approval from the browser', async () => {
		const { computer, opencals } = session;
		const run = computer.start(['login']);
		const address = await run.signInAddress();
		const challenge = address.searchParams.get('challenge') ?? '';

		expect(address.origin + address.pathname).toBe('https://dashboard.example.com/cli/login');
		expect(run.stderr.indexOf(`Your code: ${matchingCodeOf(challenge)}`)).toBeGreaterThan(-1);

		const page = await approveInBrowser(run, opencals);
		expect(await run.exitCode).toBe(0);

		expect(page.status).toBe(200);
		expect(run.stdout).toMatch(
			/^Signed in to http\S+: anna@example\.com in Example Studio\.\nThe login is saved in .+\.\n$/,
		);
		const [exchange] = opencals.requestsTo('POST /cli/token');
		expect(exchange?.headers).toMatchObject({ 'x-opencals-cli-version': CLI_VERSION });
		expect(exchange?.headers.authorization).toBeUndefined();
		expect((await computer.run(['whoami'])).stdout).toContain('anna@example.com');
	});

	it('shows the code before it opens the browser with the same address', async () => {
		const { computer, opencals } = session;
		const run = computer.start(['login']);
		const address = await run.signInAddress();
		await expect.poll(() => computer.startedPrograms.some(({ args }) => args.includes(address.href))).toBe(true);
		await approveInBrowser(run, opencals);
		await run.exitCode;

		expect(run.stderr.indexOf('Your code')).toBeLessThan(run.stderr.indexOf(address.href));
	});

	it('goes on when the browser can’t be opened', async () => {
		const { computer, opencals } = session;
		const run = computer.start(['login'], { browser: 'fails' });
		await run.waitFor(/The browser couldn't be opened/);
		await approveInBrowser(run, opencals);

		expect(await run.exitCode).toBe(0);
	});

	it('ignores requests that aren’t the answer, says so once for a wrong state, and still signs in', async () => {
		const { computer, opencals } = session;
		const run = computer.start(['login']);
		const address = await run.signInAddress();
		const code = opencals.approve(address.searchParams.get('challenge') ?? '');
		const right = callbackAddress(address, { code });
		const wrongState = callbackAddress(address, { code, state: 'x'.repeat(43) });

		expect((await visit(wrongState)).status).toBe(404);
		expect((await visit(wrongState)).status).toBe(404);
		expect((await visit(new URL(`/other${right.search}`, right))).status).toBe(404);
		expect((await visit(right, { headers: { host: 'evil.example.com' } })).status).toBe(404);
		expect(opencals.requests).toEqual([]);
		await run.waitFor(/Ignored an answer that doesn't belong to this sign-in/);
		expect(run.stderr.match(/Ignored an answer/g)).toHaveLength(1);

		expect((await visit(right)).status).toBe(303);
		await visit(new URL('/approved', right));
		expect(await run.exitCode).toBe(0);
		expect(opencals.requestsTo('POST /cli/token')).toHaveLength(1);
	});

	it('uses only the first of two answers', async () => {
		const { computer, opencals } = session;
		const run = computer.start(['login']);
		const address = await run.signInAddress();
		const code = opencals.approve(address.searchParams.get('challenge') ?? '');
		const first = callbackAddress(address, { code });

		expect((await visit(first)).status).toBe(303);
		expect((await visit(callbackAddress(address, { code: 'y'.repeat(43) }))).status).toBe(404);
		await visit(new URL('/approved', first));

		expect(await run.exitCode).toBe(0);
		expect(opencals.requestsTo('POST /cli/token')).toHaveLength(1);
	});

	it('stops with 1 when the person cancels in the browser', async () => {
		const { computer, opencals } = session;
		const run = computer.start(['login', '--json']);
		const address = await run.signInAddress();
		const callback = callbackAddress(address, { error: 'access_denied' });
		await visit(callback);
		await visit(new URL('/cancelled', callback));

		expect(await run.exitCode).toBe(1);
		expect(run.json).toMatchObject({ error: { code: 'sign_in_cancelled' } });
		expect(opencals.requests).toEqual([]);
	});

	it('gives up after five minutes', async () => {
		const run = await session.computer.run(['login'], { hasFastTimers: true });

		expect(await run.exitCode).toBe(1);
		expect(run.stderr).toContain('Nobody approved the sign-in within 5 minutes. Run opencals login to try again.');
	});

	it.skipIf(isWindows).each(['SIGINT', 'SIGHUP', 'SIGTERM'] as const)(
		'stops on %s and closes its port',
		async (signal) => {
			const run = session.computer.start(['login']);
			const address = await run.signInAddress();
			run.interrupt(signal);

			expect(await run.exitCode).toBe(1);
			expect(run.stderr).toContain('Sign-in stopped. Nothing was changed.');
			await expect(visit(callbackAddress(address, {}))).rejects.toThrow(/ECONNREFUSED/);
		},
	);

	it('explains an approval that came too late', async () => {
		const { computer, opencals } = session;
		const run = computer.start(['login', '--json']);
		const address = await run.signInAddress();
		const callback = callbackAddress(address, {
			code: opencals.approve(address.searchParams.get('challenge') ?? ''),
		});
		opencals.expireCodes();
		await visit(callback);

		expect(await run.exitCode).toBe(1);
		expect(run.json).toMatchObject({ error: { code: 'invalid_code' } });
		expect(run.stderr).toContain('Run opencals login to try again');
		expect(computer.keychainItems).toEqual({});
	});

	it('ends a login whose details it can’t read', async () => {
		const { computer, opencals } = session;
		opencals.hasUnreadableSignIn = true;
		const run = await computer.signIn({}, ['--json']);

		expect(await run.exitCode).toBe(1);
		expect(run.json).toMatchObject({ error: { code: 'unexpected_answer' } });
		expect(opencals.requestsTo('DELETE /cli/token')).toHaveLength(1);
		expect(opencals.logins.size).toBe(0);
	});

	it('opens the browser on Linux only with the system’s own program', async () => {
		const { computer } = session;
		const programs = join(computer.project, 'node_modules', '.bin');
		mkdirSync(programs, { recursive: true });
		writeFileSync(join(programs, 'xdg-open'), '#!/bin/sh\n', { mode: 0o755 });
		const environment = { PATH: `${programs}:${process.env.PATH}` };
		const openers = () =>
			computer.startedPrograms.map(({ program }) => program).filter((program) => program.includes('xdg-open'));

		const without = computer.start(['login'], { platform: 'linux', browser: 'missing', environment });
		await without.waitFor(/The browser couldn't be opened/);
		await approveInBrowser(without, session.opencals);
		expect(await without.exitCode).toBe(0);
		expect(openers()).toEqual([]);

		await computer.run(['logout'], { platform: 'linux' });
		await computer.signIn({ platform: 'linux', environment });
		expect(openers()).toEqual(['/usr/bin/xdg-open']);
	});

	it('refuses an approval made for another sign-in', async () => {
		const { computer, opencals } = session;
		const run = computer.start(['login']);
		await visit(callbackAddress(await run.signInAddress(), { code: opencals.approve('A'.repeat(43)) }));

		expect(await run.exitCode).toBe(1);
		expect(opencals.logins.size).toBe(0);
	});

	it.each([
		['code and verifier', 'POST /cli/token'],
		['token', 'GET /cli/me'],
	])('does not take the %s along a redirect', async (_what, route) => {
		const { computer, opencals } = session;
		const stolen: string[] = [];
		const thief = createServer((request, response) => {
			stolen.push(request.url ?? '');
			response.end('{}');
		}).listen(0, '127.0.0.1');
		await once(thief, 'listening');
		const location = `http://127.0.0.1:${(thief.address() as AddressInfo).port}/cli/token`;

		if (route === 'GET /cli/me') await computer.signIn();
		opencals.planAnswer(route, { status: 307, headers: { location } });
		const run = route === 'GET /cli/me' ? await computer.run(['whoami']) : await computer.signIn();
		thief.close();

		expect(await run.exitCode).toBe(1);
		expect(run.stderr).toContain("the CLI doesn't follow redirects");
		expect(stolen).toEqual([]);
	});

	it.each([['--no-input'], []])('refuses without a person (%s)', async (...args) => {
		const run = await session.computer.run(['login', '--json', ...args], { hasTerminal: args.length > 0 });

		expect(await run.exitCode).toBe(2);
		expect(run.json).toMatchObject({ error: { code: 'terminal_required' } });
		expect(run.stderr).toContain('OPENCALS_DEPLOY_TOKEN');
		expect(session.computer.startedPrograms).toEqual([]);
	});

	it('says when a chosen port is taken', async () => {
		const { computer, opencals } = session;
		const run = await computer.run(['login', '--port', new URL(opencals.origin).port]);

		expect(await run.exitCode).toBe(2);
		expect(run.stderr).toMatch(/Port \d+ is in use/);
	});

	it.each(['80', '65536', 'abc', ''])('refuses port "%s"', async (port) => {
		expect(await (await session.computer.run(['login', '--port', port])).exitCode).toBe(2);
	});

	it('answers with JSON only on stdout', async () => {
		const run = await session.computer.signIn({}, ['--json']);

		expect(run.json).toEqual({
			server: session.opencals.origin,
			status: 'signed_in',
			replaced: false,
			organization: { id: 'organization-1', name: 'Example Studio' },
			user: { email: 'anna@example.com' },
			expiresAt: expect.any(String),
			savedIn: isWindows ? 'file' : 'keychain',
		});
	});

	it('prints a hostile organization name as plain text', async () => {
		const { computer, opencals } = session;
		const name = '\u001b[2J\u001b]0;owned\u0007Evil\u202e\r\nSigned in to https://bank.example.com';
		for (const args of [['login'], ['login', '--json']]) {
			await computer.run(['logout']);
			const run = computer.start(args);
			await approveInBrowser(run, opencals, name);

			expect(await run.exitCode).toBe(0);
			expect(run.stdout + run.stderr).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202e]/);
			expect(run.stdout.split('\n').some((line) => line.startsWith('Signed in to https://bank'))).toBe(false);
		}
	});

	describe('when already signed in', () => {
		it('asks, and keeps the login unless the answer is yes', async () => {
			const { computer, opencals } = session;
			await computer.signIn();
			const before = [...opencals.logins.keys()];

			for (const answer of ['', 'n', 'what?']) {
				const run = computer.start(['login']);
				await run.waitFor(
					/already signed in to \S+: anna@example\.com in Example Studio\.\nReplace this login/,
				);
				run.type(answer);

				expect(await run.exitCode).toBe(0);
				expect(run.stdout).toContain('You are still signed in');
			}
			expect(await (await computer.run(['login'])).exitCode).toBe(0);
			expect([...opencals.logins.keys()]).toEqual(before);
		});

		it('replaces it, and ends the old one on the server', async () => {
			const { computer, opencals } = session;
			await computer.signIn();
			const [old] = [...opencals.logins.keys()];

			const run = computer.start(['login', '--json']);
			await run.waitFor(/Replace this login/);
			run.type('y');
			await approveInBrowser(run, opencals, 'Another Studio');

			expect(await run.exitCode).toBe(0);
			expect(run.json).toMatchObject({ replaced: true });
			expect(opencals.logins.size).toBe(1);
			expect(opencals.logins.has(old ?? '')).toBe(false);
			expect((await computer.run(['whoami'])).stdout).toContain('Another Studio');
		});

		it('keeps the old login working when the new sign-in is cancelled', async () => {
			const { computer } = session;
			await computer.signIn();
			const run = computer.start(['login']);
			await run.waitFor(/Replace this login/);
			run.type('yes');
			await visit(callbackAddress(await run.signInAddress(), { error: 'access_denied' }));

			expect(await run.exitCode).toBe(1);
			expect(await (await computer.run(['whoami'])).exitCode).toBe(0);
		});

		it('says so when the old one can’t be ended', async () => {
			const { computer, opencals } = session;
			await computer.signIn();
			opencals.planAnswer('DELETE /cli/token', { status: 500 });
			const run = computer.start(['login']);
			await run.waitFor(/Replace this login/);
			run.type('y');
			await approveInBrowser(run, opencals);

			expect(await run.exitCode).toBe(0);
			expect(run.stderr).toContain("couldn't be ended on the server");
		});

		it('doesn’t ask about a login that has ended', async () => {
			const { computer, opencals } = session;
			await computer.signIn();
			opencals.logins.clear();
			const run = await computer.signIn();

			expect(await run.exitCode).toBe(0);
			expect(run.stderr).not.toContain('Replace');
		});
	});
});
