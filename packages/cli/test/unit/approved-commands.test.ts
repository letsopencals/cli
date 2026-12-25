import { chmodSync, mkdtempSync, readdirSync, rmSync, statSync, symlinkSync, mkdirSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApprovedCommands } from '../../src/dev/approved-commands';
import { cacheFolder } from '../../src/dev/private-folder';

const PROJECT = { folder: '/projects/one', command: 'npm run dev' };

describe('ApprovedCommands', () => {
	let parent: string;
	let store: string;
	let approved: ApprovedCommands;
	beforeEach(() => {
		parent = mkdtempSync(join(tmpdir(), 'approved-'));
		store = join(parent, 'opencals-cli', 'approved-commands');
		approved = new ApprovedCommands(store);
	});
	afterEach(() => rmSync(parent, { recursive: true, force: true }));

	it('knows a command only in the folder it was approved for', async () => {
		expect(await approved.has(PROJECT)).toBe(false);
		await approved.add(PROJECT);

		expect(await new ApprovedCommands(store).has(PROJECT)).toBe(true);
		expect(await approved.has({ ...PROJECT, command: 'npm run dev && rm -r .' })).toBe(false);
		expect(await approved.has({ ...PROJECT, command: 'npm run dev ' })).toBe(false);
		expect(await approved.has({ ...PROJECT, folder: '/projects/two' })).toBe(false);
	});

	it('keeps all that are approved at the same time', async () => {
		const commands = Array.from({ length: 20 }, (_, index) => ({ ...PROJECT, command: `run ${index}` }));
		await Promise.all(commands.map((command) => new ApprovedCommands(store).add(command)));

		expect(await Promise.all(commands.map((command) => approved.has(command)))).not.toContain(false);
	});

	it.skipIf(process.platform === 'win32')('is for its owner only', async () => {
		await approved.add(PROJECT);
		const [file = ''] = readdirSync(store);
		expect(statSync(store).mode & 0o777).toBe(0o700);
		expect(statSync(join(store, file)).mode & 0o777).toBe(0o600);

		chmodSync(store, 0o770);
		await expect(approved.has(PROJECT)).rejects.toMatchObject({ code: 'folder_not_private' });
		await expect(approved.add(PROJECT)).rejects.toMatchObject({ code: 'folder_not_private' });
	});

	it.skipIf(process.platform === 'win32')('refuses a folder that is a link', async () => {
		const elsewhere = join(parent, 'elsewhere');
		mkdirSync(elsewhere);
		mkdirSync(join(parent, 'opencals-cli'));
		symlinkSync(elsewhere, store);

		await expect(approved.add(PROJECT)).rejects.toMatchObject({ code: 'folder_not_private' });
		expect(readdirSync(elsewhere)).toEqual([]);
	});
});

describe('cacheFolder', () => {
	it('is in the person’s own folders, never below the current one', () => {
		expect(cacheFolder('linux', {})).toBe(join(homedir(), '.cache', 'opencals-cli'));
		expect(cacheFolder('darwin', { XDG_CACHE_HOME: 'relative' })).toBe(join(homedir(), '.cache', 'opencals-cli'));
		expect(cacheFolder('win32', { LOCALAPPDATA: '' })).toBe(
			join(homedir(), 'AppData', 'Local', 'opencals-cli', 'cache'),
		);
	});

	it.skipIf(process.platform === 'win32')('follows XDG_CACHE_HOME', () => {
		expect(cacheFolder('linux', { XDG_CACHE_HOME: '/cache' })).toBe('/cache/opencals-cli');
	});
});
