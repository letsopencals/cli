import {
	chmodSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { approveInBrowser, type CliRun, type TestComputer } from '../support/cli-run';
import { FakeOpencals } from '../support/fake-opencals';
import { useTestSession } from './session';

const mode = (path: string) => (statSync(path).mode & 0o777).toString(8);

const savesOf = (computer: TestComputer) =>
	computer.startedPrograms.filter(({ args }) => args[0] === '-i' || args[0] === 'store').length;

describe.skipIf(process.platform === 'win32')('saved logins', () => {
	const session = useTestSession();
	const folder = () => join(session.computer.home, '.config', 'opencals-cli');
	const file = () => join(folder(), `${encodeURIComponent(session.opencals.origin)}.json`);

	describe.each(['darwin', 'linux'] as const)('on %s', (platform) => {
		it('are kept in the keychain and nowhere else', async () => {
			const { computer, opencals } = session;
			const run = await computer.signIn({ platform });

			expect(await run.exitCode).toBe(0);
			expect(run.stdout).toContain('The login is saved in the system keychain.');
			expect(computer.keychainItems).toEqual({ [opencals.origin]: [...opencals.logins.keys()][0] });
			expect(existsSync(folder())).toBe(false);

			expect(await (await computer.run(['whoami'], { platform })).exitCode).toBe(0);
			expect(await (await computer.run(['logout'], { platform })).exitCode).toBe(0);
			expect(computer.keychainItems).toEqual({});
		});

		// macOS always has its keychain program.
		it.each([...(platform === 'linux' ? (['missing'] as const) : []), 'fails', 'forgets'] as const)(
			'go to a private file when the keychain %s',
			async (keychain) => {
				const { computer } = session;
				const run = await computer.signIn({ platform, keychain });

				expect(await run.exitCode).toBe(0);
				expect(run.stdout).toContain(`The login is saved in ${file()}.`);
				expect(run.stderr).toContain("The system keychain couldn't be used");
				expect(mode(folder())).toBe('700');
				expect(mode(file())).toBe('600');
				expect(readdirSync(folder())).toHaveLength(1);

				expect(await (await computer.run(['whoami'], { platform, keychain })).exitCode).toBe(0);
				const signOut = await computer.run(['logout'], { platform, keychain });
				expect(await signOut.exitCode).toBe(keychain === 'fails' ? 1 : 0);
				expect(existsSync(file())).toBe(false);
			},
		);

		describe('with a login in the keychain that a newer one in a file hides', () => {
			const hideLogin = async () => {
				const { computer, opencals } = session;
				await computer.signIn({ platform });
				await computer.signIn({ platform, keychain: 'fails' });

				expect(opencals.logins.size).toBe(2);
				expect(Object.keys(computer.keychainItems)).toHaveLength(1);
				expect(existsSync(file())).toBe(true);
			};

			it('sign-out ends and deletes both', async () => {
				const { computer, opencals } = session;
				await hideLogin();
				const run = await computer.run(['logout'], { platform });

				expect(await run.exitCode).toBe(0);
				expect(opencals.logins.size).toBe(0);
				expect(computer.keychainItems).toEqual({});
				expect(existsSync(file())).toBe(false);
			});

			it('sign-out ends what it can read, and doesn’t claim more', async () => {
				const { computer, opencals } = session;
				await hideLogin();
				const run = await computer.run(['logout', '--json'], { platform, keychain: 'fails' });

				expect(await run.exitCode).toBe(1);
				expect(run.json).toMatchObject({ error: { code: 'keychain_unavailable' } });
				expect(run.stderr).toContain('another one may be left on this computer');
				expect(opencals.logins.size).toBe(1);
				expect(existsSync(file())).toBe(false);
			});

			it('a new sign-in ends both', async () => {
				const { computer, opencals } = session;
				await hideLogin();
				const run = computer.start(['login'], { platform });
				await run.waitFor(/Replace this login/);
				run.type('y');
				await approveInBrowser(run, opencals);

				expect(await run.exitCode).toBe(0);
				expect([...opencals.logins.keys()]).toEqual(Object.values(computer.keychainItems));
				expect(existsSync(file())).toBe(false);
			});
		});

		describe('when saving is interrupted', () => {
			const interruptSaving = async (run: CliRun) => {
				const { computer, opencals } = session;
				const savesBefore = savesOf(computer);
				await approveInBrowser(run, opencals);
				await expect.poll(() => savesOf(computer)).toBeGreaterThan(savesBefore);
				run.interrupt();
			};

			it('ends the new login and saves nothing', async () => {
				const { computer, opencals } = session;
				const run = computer.start(['login', '--json'], { platform, keychain: 'asks when saving' });
				await interruptSaving(run);

				expect(await run.exitCode).toBe(1);
				expect(run.json).toMatchObject({ error: { code: 'sign_in_stopped' } });
				expect(opencals.requestsTo('POST /cli/token')).toHaveLength(1);
				expect(opencals.logins.size).toBe(0);
				expect(computer.keychainItems).toEqual({});
				expect(existsSync(file())).toBe(false);
			});

			it('leaves an earlier login saved and valid', async () => {
				const { computer, opencals } = session;
				await computer.signIn({ platform });
				const run = computer.start(['login'], { platform, keychain: 'asks when saving' });
				await run.waitFor(/Replace this login/);
				run.type('y');
				await interruptSaving(run);

				expect(await run.exitCode).toBe(1);
				expect([...opencals.logins.keys()]).toEqual(Object.values(computer.keychainItems));
				expect(await (await computer.run(['whoami'], { platform })).exitCode).toBe(0);
			});
		});

		it('are put back in order when the earlier file can’t be deleted', async () => {
			const { computer, opencals } = session;
			await computer.signIn({ platform, keychain: 'missing' });
			chmodSync(folder(), 0o500);
			const run = computer.start(['login', '--json'], { platform });
			await run.waitFor(/Replace this login/);
			run.type('y');
			await approveInBrowser(run, opencals);
			await run.exitCode;
			chmodSync(folder(), 0o700);

			expect(run.json).toMatchObject({ error: { code: 'login_file_failed' } });
			expect(run.stderr).toMatch(/The earlier login in .+ couldn't be deleted \(EACCES\)/);
			expect(computer.keychainItems).toEqual({});
			expect(opencals.logins.size).toBe(1);
			expect(await (await computer.run(['whoami'], { platform })).exitCode).toBe(0);
		});
	});

	it('are not taken for missing when the person leaves the Linux keyring locked', async () => {
		const { computer, opencals } = session;
		await computer.signIn({ platform: 'linux' });

		for (const command of ['whoami', 'logout']) {
			const run = await computer.run([command, '--json'], { platform: 'linux', keychain: 'stays locked' });

			expect(await run.exitCode).toBe(1);
			expect(run.json).toMatchObject({ error: { code: 'keychain_unavailable' } });
		}
		expect(opencals.logins.size).toBe(1);
	});

	it('are in a file on Windows, without a warning', async () => {
		const { computer } = session;
		const run = await computer.signIn({ platform: 'win32' });

		expect(await run.exitCode).toBe(0);
		expect(run.stdout).toContain(join(computer.home, 'AppData', 'Local', 'opencals-cli'));
		expect(run.stderr).not.toContain('keychain');
	});

	it('move from the file to the keychain when that works again', async () => {
		const { computer, opencals } = session;
		await computer.signIn({ platform: 'darwin', keychain: 'fails' });
		opencals.logins.clear();
		await computer.signIn({ platform: 'darwin' });

		expect(existsSync(file())).toBe(false);
		expect(Object.keys(computer.keychainItems)).toHaveLength(1);
	});

	it('say so when the keychain can’t be read, instead of "not signed in"', async () => {
		const { computer } = session;
		await computer.signIn({ platform: 'darwin' });

		for (const command of ['whoami', 'logout']) {
			const run = await computer.run([command, '--json'], { platform: 'darwin', keychain: 'fails' });

			expect(await run.exitCode).toBe(1);
			expect(run.json).toMatchObject({ error: { code: 'keychain_unavailable' } });
		}
	});

	it('are not used or replaced through a link', async () => {
		const { computer, opencals } = session;
		const target = join(computer.folder, 'target.json');
		writeFileSync(target, JSON.stringify({ token: opencals.addLogin() }), { mode: 0o600 });
		mkdirSync(folder(), { recursive: true, mode: 0o700 });
		symlinkSync(target, file());

		for (const command of ['whoami', 'login', 'logout']) {
			const run = await computer.run([command, '--json']);

			expect(await run.exitCode).toBe(1);
			expect(run.json).toMatchObject({ error: { code: 'login_file_is_link' } });
		}
		expect(opencals.requests).toEqual([]);
	});

	it('are not used from a file others can read, and a new sign-in repairs that', async () => {
		const { computer } = session;
		const options = { platform: 'linux', keychain: 'missing' } as const;
		await computer.signIn(options);
		chmodSync(file(), 0o644);

		const run = await computer.run(['whoami', '--json'], options);
		expect(run.json).toMatchObject({ error: { code: 'login_file_not_private' } });

		expect(await (await computer.signIn(options)).exitCode).toBe(0);
		expect(mode(file())).toBe('600');
	});

	it('are refused in a folder others can write to, before the browser opens', async () => {
		const { computer } = session;
		mkdirSync(folder(), { recursive: true });
		chmodSync(folder(), 0o777);
		const run = await computer.run(['login', '--json'], { platform: 'linux', keychain: 'missing' });

		expect(await run.exitCode).toBe(1);
		expect(run.json).toMatchObject({ error: { code: 'login_folder_not_private' } });
		expect(mode(folder())).toBe('777');
		expect(computer.startedPrograms).toEqual([]);
	});

	it('leave the files and permissions of other Opencals tools alone', async () => {
		const { computer } = session;
		const otherFolder = join(computer.home, '.config', 'opencals');
		mkdirSync(otherFolder, { recursive: true });
		chmodSync(otherFolder, 0o755);
		writeFileSync(join(otherFolder, 'tool.conf'), 'theirs');
		await computer.signIn({ platform: 'linux', keychain: 'missing' });

		expect(mode(otherFolder)).toBe('755');
		expect(readdirSync(otherFolder)).toEqual(['tool.conf']);
	});

	it('are not left behind on the server when they can’t be saved', async () => {
		const { computer, opencals } = session;
		const run = computer.start(['login'], { platform: 'linux', keychain: 'missing' });
		await run.signInAddress();
		writeFileSync(join(computer.home, '.config'), 'a file where the folder should be');
		await approveInBrowser(run, opencals);

		expect(await run.exitCode).toBe(1);
		expect(run.stderr).toMatch(/The login couldn't be saved in .+ \((ENOTDIR|EEXIST)\)/);
		expect(opencals.requestsTo('DELETE /cli/token')).toHaveLength(1);
		expect(opencals.logins.size).toBe(0);
	});

	it('are kept for each server', async () => {
		const { computer, opencals } = session;
		const other = await FakeOpencals.start();
		await computer.signIn();

		const elsewhere = await computer.run(['whoami', '--json', '--server', other.origin]);
		expect(elsewhere.json).toMatchObject({ error: { code: 'not_signed_in' } });
		expect(other.requests).toEqual([]);

		await computer.run(['logout', '--server', other.origin]);
		expect(opencals.logins.size).toBe(1);
		await other.stop();
	});

	it('don’t change what is in the file for people to read', async () => {
		await session.computer.signIn({ platform: 'linux', keychain: 'missing' });

		expect(JSON.parse(readFileSync(file(), 'utf8'))).toEqual({
			server: session.opencals.origin,
			token: expect.stringMatching(/^odc_/),
		});
	});
});

describe('the current folder', () => {
	const session = useTestSession();

	it('can’t choose the server or the login', async () => {
		const { computer, opencals } = session;
		const other = await FakeOpencals.start();
		const settings = `OPENCALS_SERVER=${other.origin}\nserver = "${other.origin}"\n`;
		for (const name of ['.env', '.env.local', '.opencalsrc', 'opencals.app.toml']) {
			writeFileSync(join(computer.project, name), settings);
		}
		writeFileSync(join(computer.project, 'package.json'), JSON.stringify({ opencals: { server: other.origin } }));
		await computer.signIn();
		await computer.run(['whoami']);
		await computer.run(['logout']);

		expect(other.requests).toEqual([]);
		expect(opencals.requests.length).toBeGreaterThan(2);
		expect(readdirSync(computer.project)).toHaveLength(5);
		await other.stop();
	});
});
