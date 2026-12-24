import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LoginFiles, loginFolder } from '../../src/credentials/login-file';

const ORIGIN = 'https://api.example.com';
const TOKEN = `odc_${'x'.repeat(43)}`;
const mode = (path: string) => (statSync(path).mode & 0o777).toString(8);

describe.skipIf(process.platform === 'win32')('LoginFiles', () => {
	let parent: string;
	let folder: string;
	let files: LoginFiles;

	beforeEach(() => {
		parent = mkdtempSync(join(tmpdir(), 'login-files-'));
		folder = join(parent, 'opencals-cli');
		files = new LoginFiles(folder);
	});
	afterEach(() => rmSync(parent, { recursive: true, force: true }));

	it('reads nothing where nothing was saved', async () => {
		expect(await files.read(ORIGIN)).toBeNull();
	});

	it('saves for the owner only, whatever the umask, and leaves no other file', async () => {
		const umask = process.umask(0);
		await files.write(ORIGIN, 'an-older-token').finally(() => process.umask(umask));
		await files.write(ORIGIN, TOKEN);

		expect(await files.read(ORIGIN)).toBe(TOKEN);
		expect(mode(folder)).toBe('700');
		expect(mode(files.pathOf(ORIGIN))).toBe('600');
		expect(readdirSync(folder)).toHaveLength(1);
	});

	it.each([0o755, 0o711])(
		'uses a folder others can only look into (%o), and leaves it as it is',
		async (openMode) => {
			mkdirSync(folder);
			chmodSync(folder, openMode);
			await files.write(ORIGIN, TOKEN);

			expect(await files.read(ORIGIN)).toBe(TOKEN);
			expect(mode(folder)).toBe(openMode.toString(8));
			expect(mode(files.pathOf(ORIGIN))).toBe('600');
		},
	);

	it.each([0o770, 0o707, 0o777])(
		'refuses a folder others can write to (%o), and leaves it as it is',
		async (openMode) => {
			await files.write(ORIGIN, TOKEN);
			chmodSync(folder, openMode);

			await expect(files.read(ORIGIN)).rejects.toMatchObject({ code: 'login_folder_not_private' });
			await expect(files.write(ORIGIN, 'new')).rejects.toMatchObject({ code: 'login_folder_not_private' });
			expect(mode(folder)).toBe(openMode.toString(8));
			expect(readdirSync(folder)).toHaveLength(1);
			expect(readFileSync(files.pathOf(ORIGIN), 'utf8')).toContain(TOKEN);
		},
	);

	it('keeps servers apart', async () => {
		await files.write(ORIGIN, TOKEN);
		await files.write('http://localhost:3000', 'another');
		await files.remove(ORIGIN);

		expect(await files.read(ORIGIN)).toBeNull();
		expect(await files.read('http://localhost:3000')).toBe('another');
	});

	it.each([0o640, 0o604, 0o644])('does not use a file with mode %o', async (openMode) => {
		await files.write(ORIGIN, TOKEN);
		chmodSync(files.pathOf(ORIGIN), openMode);

		await expect(files.read(ORIGIN)).rejects.toMatchObject({ code: 'login_file_not_private' });
	});

	it('neither reads nor saves through a link', async () => {
		const target = join(parent, 'target.json');
		writeFileSync(target, JSON.stringify({ token: TOKEN }), { mode: 0o600 });
		mkdirSync(folder, { mode: 0o700 });
		symlinkSync(target, files.pathOf(ORIGIN));

		await expect(files.read(ORIGIN)).rejects.toMatchObject({ code: 'login_file_is_link' });
		await expect(files.write(ORIGIN, 'new')).rejects.toMatchObject({ code: 'login_file_is_link' });
		expect(readFileSync(target, 'utf8')).toContain(TOKEN);
	});

	it('refuses a folder that is a link, also one to nowhere', async () => {
		const target = join(parent, 'elsewhere');
		symlinkSync(target, folder);
		await expect(files.read(ORIGIN)).rejects.toMatchObject({ code: 'login_file_is_link' });
		await expect(files.write(ORIGIN, TOKEN)).rejects.toThrow();
		expect(existsSync(target)).toBe(false);

		mkdirSync(target);
		await expect(files.write(ORIGIN, TOKEN)).rejects.toMatchObject({ code: 'login_file_is_link' });
		expect(readdirSync(target)).toEqual([]);
	});

	it.each(['', 'not json', '[]', '{"token":1}', '{"token":""}'])('says so when the file holds %j', async (text) => {
		mkdirSync(folder, { mode: 0o700 });
		writeFileSync(files.pathOf(ORIGIN), text, { mode: 0o600 });

		await expect(files.read(ORIGIN)).rejects.toMatchObject({ code: 'login_damaged' });
	});
});

describe('loginFolder', () => {
	it('is in the person’s own folders, never below the current one', () => {
		expect(loginFolder('linux', {})).toBe(join(homedir(), '.config', 'opencals-cli'));
		expect(loginFolder('darwin', { XDG_CONFIG_HOME: 'relative' })).toBe(join(homedir(), '.config', 'opencals-cli'));
		expect(loginFolder('win32', { LOCALAPPDATA: '' })).toBe(join(homedir(), 'AppData', 'Local', 'opencals-cli'));
	});

	it.skipIf(process.platform === 'win32')('follows XDG_CONFIG_HOME', () => {
		expect(loginFolder('linux', { XDG_CONFIG_HOME: '/config' })).toBe('/config/opencals-cli');
	});
});
