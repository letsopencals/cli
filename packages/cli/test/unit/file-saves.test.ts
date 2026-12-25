import { mkdtempSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileSaves } from '../../src/dev/file-saves';
import { until } from '../support/processes';

const pause = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));
/** Longer than it takes to notice a save. */
const QUIET_MS = 900;

describe('FileSaves', () => {
	let folder: string;
	let path: string;
	let stop: AbortController;
	let turns: number;
	let ended: Promise<void>;

	beforeEach(() => {
		folder = mkdtempSync(join(tmpdir(), 'file-saves-'));
		path = join(folder, 'opencals.app.toml');
		writeFileSync(path, 'one');
		stop = new AbortController();
		turns = 0;
	});
	afterEach(async () => {
		stop.abort();
		await ended;
		rmSync(folder, { recursive: true, force: true });
	});

	async function watch(turn: () => Promise<unknown> = async () => undefined): Promise<void> {
		const saves = await FileSaves.since(path);
		ended = (async () => {
			for await (const _ of saves.until(stop.signal)) {
				turns++;
				await turn();
			}
		})();
	}

	const expectTurns = async (count: number) => {
		await until(() => turns >= count, `${count} turns`);
		await pause(QUIET_MS);
		expect(turns).toBe(count);
	};

	it('gives nothing while nobody saves', async () => {
		await watch();
		await pause(QUIET_MS);

		expect(turns).toBe(0);
	});

	it('gives one turn for each save', async () => {
		await watch();
		writeFileSync(path, 'two');
		await expectTurns(1);
		writeFileSync(path, 'six');
		await expectTurns(2);
	});

	it('gives one turn when an editor replaces the file, and keeps watching', async () => {
		await watch();
		for (const count of [1, 2]) {
			writeFileSync(`${path}.tmp`, 'new');
			renameSync(path, `${path}~`);
			await pause(300);
			renameSync(`${path}.tmp`, path);
			await expectTurns(count);
		}
	});

	it('waits until the file has stopped changing', async () => {
		await watch();
		for (let part = 0; part < 12; part++) {
			writeFileSync(path, 'x'.repeat(10 + part));
			await pause(100);
			expect(turns).toBe(0);
		}
		await expectTurns(1);
	});

	it('says nothing when the file goes away, and nothing when the same one comes back', async () => {
		await watch();
		renameSync(path, `${path}.away`);
		await pause(QUIET_MS);
		renameSync(`${path}.away`, path);
		await pause(QUIET_MS);
		expect(turns).toBe(0);

		rmSync(path);
		await pause(QUIET_MS);
		writeFileSync(path, 'back');
		await expectTurns(1);
	});

	it('notices a save between the first look and the start of the watching', async () => {
		const saves = await FileSaves.since(path);
		writeFileSync(path, 'meanwhile');
		await pause(QUIET_MS);
		ended = (async () => {
			for await (const _ of saves.until(stop.signal)) turns++;
		})();

		await expectTurns(1);
	});

	it('gives one more turn for all the saves during a turn, and never two at once', async () => {
		let running = 0;
		await watch(async () => {
			expect(++running).toBe(1);
			await pause(1_000);
			running--;
		});
		writeFileSync(path, 'two');
		await until(() => turns === 1, 'the first turn');
		for (const text of ['three', 'four', 'fives']) {
			writeFileSync(path, text);
			await pause(100);
		}

		await expectTurns(2);
	});

	it.skipIf(process.platform === 'win32')('follows a link to the file', async () => {
		const target = join(folder, 'shared.toml');
		renameSync(path, target);
		symlinkSync(target, path);
		await watch();
		utimesSync(target, new Date(), new Date(Date.now() + 5_000));

		await expectTurns(1);
	});
});
