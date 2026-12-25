import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProgramStart } from '../../src/dev/program';
import { runUntilStopped, type RunningPrograms } from '../../src/dev/run-until-stopped';
import { endAll, isRunning, until, writtenIds } from '../support/processes';
import { TestOutput } from '../support/test-output';

describe('programs', () => {
	let folder: string;
	let lines: string[];
	beforeEach(() => {
		folder = realpathSync(mkdtempSync(join(tmpdir(), 'programs-')));
		lines = [];
	});
	afterEach(() => {
		endAll(folder);
		rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
	});

	/** Runs JavaScript as the program. */
	const script = (code: string): ProgramStart => ({
		name: 'The server',
		label: 'server',
		program: process.execPath,
		args: ['--input-type=module', '-e', code],
		folder,
		environment: process.env,
		advice: 'Try something else.',
		onLine: (line) => lines.push(line),
	});
	const run = (work: (programs: RunningPrograms) => Promise<void>) => runUntilStopped(new TestOutput(), work);
	const runScript = (code: string) => run(async (programs) => void programs.start(script(code)));

	it('gives whole lines, also when they come in pieces or from both streams', async () => {
		const code = `
			const euro = Buffer.from('€');
			process.stdout.write('one ');
			process.stdout.write(euro.subarray(0, 1));
			setTimeout(() => {
				process.stdout.write(euro.subarray(1));
				process.stdout.write('\\r\\ntwo\\n\\nthe end');
				process.stderr.write('an error\\n');
			}, 50);`;

		await expect(runScript(code)).rejects.toMatchObject({ code: 'program_ended' });
		expect(lines.filter((line) => line !== 'an error')).toEqual(['one €', 'two', '', 'the end']);
		expect(lines).toContain('an error');
	});

	it('says how it ended, with its last ten lines and the advice', async () => {
		const code = `for (let n = 1; n <= 30; n++) console.log('line ' + n); process.exitCode = 4;`;
		const failure = (await runScript(code).catch((error: unknown) => error)) as Error;

		expect(failure.message.split('\n')).toEqual([
			'The server ended with exit code 4. The last lines it printed:',
			...Array.from({ length: 10 }, (_, index) => `server | line ${index + 21}`),
			'Try something else.',
		]);
	});

	it('counts an end without an error as an end too', async () => {
		await expect(runScript('')).rejects.toThrow('The server ended with exit code 0. It printed nothing.');
	});

	it('says so when a program can’t be started', async () => {
		const start = { ...script(''), program: join(folder, 'no-such-program') };

		await expect(run(async (programs) => void programs.start(start))).rejects.toMatchObject({
			code: 'program_not_started',
			message: expect.stringContaining("The server couldn't be started (ENOENT)."),
		});
	});

	it('says the same when the system refuses on the spot', async () => {
		const file = join(folder, 'a-file');
		writeFileSync(file, '');
		const start = { ...script(''), folder: file };

		await expect(run(async (programs) => void programs.start(start))).rejects.toMatchObject({
			code: 'program_not_started',
			message: expect.stringMatching(/^The server couldn't be started \(E[A-Z]+\)\.[^]*\nTry something else\.$/),
		});
	});

	it('keeps the input open, so that a watcher doesn’t stop', async () => {
		const code = `
			process.stdin.on('end', () => process.exit(1)).resume();
			setTimeout(() => process.exit(5), 300);`;

		await expect(runScript(code)).rejects.toThrow('exit code 5');
	});

	it('ends the programs when the work fails, and passes the reason on', async () => {
		let resolve!: () => void;
		const running = new Promise<void>((done) => (resolve = done));
		const code = `
			import { writeFileSync } from 'node:fs';
			writeFileSync(${JSON.stringify(join(folder, 'one.pid'))}, String(process.pid));
			console.log('runs');
			setInterval(() => undefined, 1000);`;
		const work = async (programs: RunningPrograms) => {
			programs.start({ ...script(code), onLine: () => resolve() });
			await running;
			throw new Error('refused by the server');
		};

		await expect(run(work)).rejects.toThrow('refused by the server');
		expect(writtenIds(folder)).toHaveLength(1);
		expect(writtenIds(folder).some(isRunning)).toBe(false);
	});

	it('stops the work the moment a program ends, and still tells its last lines', async () => {
		// The child keeps the output open, so the last lines take their time.
		const code = `
			import { spawn } from 'node:child_process';
			spawn(process.execPath, ['-e', 'setTimeout(() => undefined, 3000)'], { stdio: 'inherit' }).unref();
			console.log(process.pid);
			process.exitCode = 2;`;
		let wasStopped: boolean | undefined;
		const work = async (programs: RunningPrograms) => {
			programs.start(script(code));
			await until(() => lines.length > 0 && !isRunning(Number(lines[0])), 'the program has ended');
			await new Promise((resolve) => setTimeout(resolve, 100));
			wasStopped = programs.stop.aborted;
			programs.stop.throwIfAborted();
		};

		await expect(run(work)).rejects.toThrow(/ended with exit code 2\. The last lines it printed:\nserver \| \d+/);
		expect(wasStopped).toBe(true);
	});

	it('starts nothing anymore once it is stopping', async () => {
		let late: unknown;
		const work = async (programs: RunningPrograms) => {
			programs.start(script('process.exit(2)'));
			await new Promise((resolve) => programs.stop.addEventListener('abort', resolve));
			try {
				programs.start(script(`console.log('late')`));
			} catch (error) {
				late = error;
			}
		};

		await expect(run(work)).rejects.toThrow('exit code 2');
		await until(() => late !== undefined, 'the late start was tried');
		expect(late).toMatchObject({ name: 'AbortError' });
		expect(lines).toEqual([]);
	});

	it.skipIf(process.platform === 'win32')('doesn’t wait for something that left the tree on purpose', async () => {
		const code = `
			import { spawn } from 'node:child_process';
			import { writeFileSync } from 'node:fs';
			const daemon = spawn(process.execPath, ['-e', 'setInterval(() => undefined, 1000)'], {
				detached: true,
				stdio: 'inherit',
			});
			writeFileSync(${JSON.stringify(join(folder, 'daemon.pid'))}, String(daemon.pid));
			process.exit(6);`;

		await expect(runScript(code)).rejects.toThrow('exit code 6');
		expect(writtenIds(folder).every(isRunning)).toBe(true);
	});

	it('leaves no signal listeners behind', async () => {
		const count = () => process.listenerCount('SIGINT') + process.listenerCount('exit');
		const before = count();
		await runScript('').catch(() => undefined);

		expect(count()).toBe(before);
	});
});
