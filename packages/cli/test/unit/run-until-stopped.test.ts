import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'tsdown';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { endAll, isRunning, until, writtenIds } from '../support/processes';

const TREE = fileURLToPath(new URL('../support/fake-tree.mjs', import.meta.url));
const HOST = fileURLToPath(new URL('../support/dev-host.ts', import.meta.url));
const isWindows = process.platform === 'win32';

describe('runUntilStopped, in a process of its own', () => {
	let built: string;
	let folder: string;
	let host: ChildProcess;
	let printed: string;
	let exit: Promise<unknown[]>;

	beforeAll(async () => {
		built = realpathSync(mkdtempSync(join(tmpdir(), 'dev-host-')));
		await build({
			config: false,
			entry: { 'dev-host': HOST },
			outDir: built,
			format: 'esm',
			platform: 'node',
			target: 'node20',
			dts: false,
			logLevel: 'silent',
			outputOptions: { entryFileNames: 'dev-host.mjs' },
		});
	});
	afterAll(() => rmSync(built, { recursive: true, force: true }));

	beforeEach(() => {
		folder = realpathSync(mkdtempSync(join(tmpdir(), 'dev-programs-')));
		printed = '';
	});
	afterEach(() => {
		host.kill('SIGKILL');
		endAll(folder);
		rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
	});

	/** Both programs, each three processes deep. */
	async function start(mode: string, ...words: string[]): Promise<number[]> {
		host = spawn(process.execPath, [join(built, 'dev-host.mjs'), mode, folder, TREE, ...words], {
			stdio: 'pipe',
			detached: !isWindows,
		});
		host.stderr?.setEncoding('utf8').on('data', (text: string) => (printed += text));
		exit = once(host, 'close');
		await until(() => writtenIds(folder).length === 6, 'all six processes run');

		return writtenIds(folder);
	}

	/** As a terminal does: to every process of the group in front. */
	const interrupt = (signal: NodeJS.Signals) => process.kill(-(host.pid ?? 0), signal);

	const expectAllGone = (ids: number[]) => until(() => !ids.some(isRunning), 'every process is gone');

	it.skipIf(isWindows).each(['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'] as const)(
		'ends both programs and all they started on %s',
		async (signal) => {
			const ids = await start('run');
			interrupt(signal);

			expect(await exit).toEqual([0, null]);
			expect(printed).toContain('stopped by the person');
			await expectAllGone(ids);
		},
	);

	it.skipIf(isWindows)('ends programs that ignore the request by force, after a few seconds', async () => {
		const ids = await start('run', 'stubborn');
		const startedAt = performance.now();
		interrupt('SIGINT');

		expect(await exit).toEqual([0, null]);
		expect(performance.now() - startedAt).toBeGreaterThan(4_500);
		await expectAllGone(ids);
	});

	it.skipIf(isWindows)('ends them right away on a second Ctrl+C', async () => {
		const ids = await start('run', 'stubborn');
		const startedAt = performance.now();
		interrupt('SIGINT');
		await new Promise((resolve) => setTimeout(resolve, 700));
		expect(ids.every(isRunning)).toBe(true);
		interrupt('SIGINT');

		expect(await exit).toEqual([0, null]);
		expect(performance.now() - startedAt).toBeLessThan(3_500);
		await expectAllGone(ids);
	});

	it.skipIf(isWindows)('takes one Ctrl+C that arrives twice for one', async () => {
		await start('run', 'stubborn');
		const startedAt = performance.now();
		interrupt('SIGINT');
		interrupt('SIGTERM');
		await exit;

		expect(performance.now() - startedAt).toBeGreaterThan(4_500);
	});

	it('ends everything when one program ends, also what that one left behind', async () => {
		const ids = await start('run', 'leaves');
		await until(() => existsSync(join(folder, 'server-ready')), 'the tree is complete');

		expect(await exit).toEqual([1, null]);
		expect(printed).toMatch(/failed: The (server|tunnel) ended with exit code 3\. The last lines it printed:/);
		expect(printed).toMatch(/^(server|tunnel) \| \1 1 runs$/m);
		// Windows can't find what a program left behind once the program is gone.
		if (!isWindows) await expectAllGone(ids);
	});

	it('ends everything when the CLI itself crashes', async () => {
		const ids = await start('crash', 'stubborn');
		host.stdin?.write('now\n');

		expect(await exit).toEqual([1, null]);
		expect(printed).toContain('nobody catches this');
		await expectAllGone(ids);
	});

	it('ends everything when something ends the CLI on the spot', async () => {
		const ids = await start('exit', 'stubborn');
		host.stdin?.write('now\n');

		expect(await exit).toEqual([7, null]);
		await expectAllGone(ids);
	});
});
