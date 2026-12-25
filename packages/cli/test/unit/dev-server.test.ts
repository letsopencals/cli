import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startDevServer, type DevServer } from '../../src/dev/dev-server';
import { assertPortFree, untilPortAnswers } from '../../src/dev/local-port';
import { runUntilStopped, type RunningPrograms } from '../../src/dev/run-until-stopped';
import { TestOutput } from '../support/test-output';

const LISTEN = `require('node:http').createServer((_, response) => response.end('ok')).listen(Number(process.env.PORT)`;

async function listen(address: string, port = 0): Promise<Server> {
	const server = createServer().listen(port, address);
	await once(server, 'listening');

	return server;
}

const portOf = (server: Server) => (server.address() as AddressInfo).port;

async function freePort(): Promise<number> {
	const server = await listen('127.0.0.1');
	const port = portOf(server);
	await new Promise((resolve) => server.close(resolve));

	return port;
}

describe('startDevServer', () => {
	const done = new Error('done');
	let folder: string;
	let output: TestOutput;
	let port: number;
	beforeEach(async () => {
		folder = realpathSync(mkdtempSync(join(tmpdir(), 'dev-server-')));
		output = new TestOutput();
		port = await freePort();
	});
	afterEach(() => {
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
		rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
	});

	/** Runs the code as the project's own `node server.cjs`. */
	function run(code: string, use: (server: DevServer, programs: RunningPrograms) => Promise<void>): Promise<void> {
		writeFileSync(join(folder, 'server.cjs'), code);

		return runUntilStopped(output, async (programs) => {
			const settings = { PORT: String(port), APP_BASE_URL: 'https://some-name.trycloudflare.com' };
			await use(startDevServer(programs, { command: 'node server.cjs', port, folder, settings, output }), programs);
			throw done;
		});
	}

	it.each(['', `, '127.0.0.1'`, `, 'localhost'`])('waits until the port answers (listen%s)', async (host) => {
		await expect(
			run(`setTimeout(() => ${LISTEN}${host}), 300)`, async (server) => {
				await server.untilItAnswers();
				await expect(assertPortFree(port)).rejects.toMatchObject({ code: 'port_in_use' });
			}),
		).rejects.toBe(done);
	});

	it('runs a line for the shell', async () => {
		const command = 'echo first && echo second';
		const work = async (programs: RunningPrograms) => {
			startDevServer(programs, { command, port, folder, settings: {}, output });
		};

		await expect(runUntilStopped(output, work)).rejects.toThrow('The dev server ended with exit code 0');
		expect(output.lines.map((line) => line.trim())).toEqual(['dev | first', 'dev | second']);
	});

	it('gives it the settings and no credentials', async () => {
		vi.stubEnv('OPENCALS_DEPLOY_TOKEN', 'x');
		vi.stubEnv('MY_OWN_SETTING', 'mine');
		const code = `
			const { APP_BASE_URL, MY_OWN_SETTING, OPENCALS_DEPLOY_TOKEN } = process.env;
			console.log(APP_BASE_URL, MY_OWN_SETTING, OPENCALS_DEPLOY_TOKEN);`;

		await expect(run(code, async (server) => server.untilItAnswers())).rejects.toThrow('ended');
		expect(output.lines).toEqual(['dev | https://some-name.trycloudflare.com mine undefined']);
	});

	it('labels every line, and lets none pass for a line of the CLI', async () => {
		const code = `
			process.stdout.write('\\x1b[31mred\\x1b[0m\\x1b[2A\\x1b[2K\\rYou are signed in\\r\\n');
			process.stdout.write('one\\u2028two\\vthree\\u0085four\\n');
			process.stdout.write('odc_' + 'x'.repeat(43) + '\\n');`;

		await expect(run(code, async (server) => server.untilItAnswers())).rejects.toThrow('ended');
		for (const line of output.lines) expect(line).toMatch(/^dev \| /);
		expect(output.lines).toContain('dev | You are signed in');
		expect(output.printed.text).not.toMatch(/\x1b|\u2028|\u0085|x{43}/);
	});

	it('names the port when nothing answers there', async () => {
		const { setTimeout } = globalThis;
		vi.spyOn(globalThis, 'setTimeout').mockImplementation(((callback: () => void, delay = 0, ...args: []) =>
			setTimeout(callback, delay === 120_000 ? 1_000 : delay, ...args)) as typeof setTimeout);
		const work = run(`console.log('on another port'); setInterval(() => {}, 1000)`, (server) =>
			server.untilItAnswers(),
		);

		await expect(work).rejects.toMatchObject({
			code: 'dev_server_not_answering',
			message: expect.stringContaining(`nothing answers on port ${port} after 120 seconds`),
		});
	});

	it('doesn’t count as answering when it is stopped meanwhile', async () => {
		let result: unknown;
		const waiting = run(`setTimeout(() => process.exit(9), 300)`, async (server) => {
			result = await server.untilItAnswers().catch((error: unknown) => error);
		});

		await expect(waiting).rejects.toThrow('exit code 9');
		await vi.waitFor(() => expect(result).toMatchObject({ name: 'AbortError' }));
	});
});

describe('ports', () => {
	it('are free when nothing listens', async () => {
		await expect(assertPortFree(await freePort())).resolves.toBeUndefined();
	});

	it.each(['127.0.0.1', '::1', '::', '0.0.0.0'])('are in use when something listens on %s', async (address) => {
		const server = await listen(address);

		await expect(assertPortFree(portOf(server))).rejects.toMatchObject({ code: 'port_in_use' });
		await untilPortAnswers(portOf(server), new AbortController().signal);
		server.close();
	});

	it('are not waited for after a stop', async () => {
		const stop = new AbortController();
		const waiting = untilPortAnswers(await freePort(), stop.signal);
		stop.abort();

		await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
	});
});
