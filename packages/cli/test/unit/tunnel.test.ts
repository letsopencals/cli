import type * as childProcess from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CliError } from '../../src/core/cli-error';
import { untilNameIsPublic } from '../../src/dev/public-name';
import { runUntilStopped } from '../../src/dev/run-until-stopped';
import { startTunnel, type Tunnel } from '../../src/dev/tunnel';
import { TestOutput } from '../support/test-output';

const FAKE = fileURLToPath(new URL('../support/fake-cloudflared.mjs', import.meta.url));

/** Whatever path is started, it is the fake that runs, in the same way on every system. */
vi.mock('node:child_process', async (importOriginal) => {
	const original = await importOriginal<typeof childProcess>();
	const spawn = (_program: string, args: string[], options: childProcess.SpawnOptions) =>
		original.spawn(process.execPath, [FAKE, ...args], options);

	return { ...original, spawn };
});

vi.mock('../../src/dev/public-name', () => ({ untilNameIsPublic: vi.fn(async () => undefined) }));

describe('startTunnel', () => {
	let folder: string;
	beforeEach(() => {
		folder = realpathSync(mkdtempSync(join(tmpdir(), 'tunnel-')));
	});
	afterEach(() => {
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
		rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
	});

	/** Resolves with the failure, or stops the tunnel once `use` is done. */
	async function withTunnel(mode: string, use: (tunnel: Tunnel) => Promise<void>): Promise<CliError | undefined> {
		vi.stubEnv('FAKE_TUNNEL', mode);
		const done = new Error('done');
		const work = runUntilStopped(new TestOutput(), async (programs) => {
			await use(startTunnel(programs, join(folder, 'cloudflared'), 3000));
			throw done;
		});
		const failure: unknown = await work.catch((error: unknown) => error);

		return failure === done ? undefined : (failure as CliError);
	}

	const shortenTimeouts = () => {
		const { setTimeout } = globalThis;
		vi.spyOn(globalThis, 'setTimeout').mockImplementation(((callback: () => void, delay = 0, ...args: []) =>
			setTimeout(callback, delay === 60_000 ? 1_000 : delay, ...args)) as typeof setTimeout);
	};

	it('gives the address and says when it is connected', async () => {
		let address = '';
		const failure = await withTunnel('works', async (tunnel) => {
			address = await tunnel.untilItHasAnAddress();
			await tunnel.untilItIsConnected();
		});

		expect(failure).toBeUndefined();
		expect(address).toBe('https://four-words-in-one.trycloudflare.com');
		expect(untilNameIsPublic).toHaveBeenCalledWith(
			'four-words-in-one.trycloudflare.com',
			'trycloudflare.com',
			expect.any(AbortSignal),
		);
	});

	it('is a quick tunnel to the port, whatever the person set for cloudflared', async () => {
		vi.stubEnv('TUNNEL_TOKEN', 'x');
		vi.stubEnv('TUNNEL_URL', 'http://localhost:9999');
		vi.stubEnv('NO_TLS_VERIFY', 'true');
		vi.stubEnv('OPENCALS_DEPLOY_TOKEN', 'x');
		vi.stubEnv('HTTPS_PROXY', 'http://proxy.example.com');
		await withTunnel('works', (tunnel) => tunnel.untilItIsConnected());

		const started = JSON.parse(readFileSync(join(folder, 'started.json'), 'utf8')) as {
			args: string[];
			environment: Record<string, string>;
		};
		expect(started.args.join(' ')).toBe(
			`tunnel --config ${devNull} --no-autoupdate --grace-period 1s --url http://localhost:3000`,
		);
		const names = Object.keys(started.environment);
		expect(names.filter((name) => /^TUNNEL_|^NO_|^OPENCALS_/i.test(name))).toEqual([]);
		expect(names).toContain('HTTPS_PROXY');
	});

	it('shows why cloudflared gave up, and the way out', async () => {
		const failure = await withTunnel('refused', async (tunnel) => void (await tunnel.untilItHasAnAddress()));

		expect(failure?.code).toBe('program_ended');
		expect(failure?.message).toContain('The tunnel ended with exit code 1.');
		expect(failure?.message).toContain('cloudflared | 2026-01-01T00:00:00Z ERR failed to request quick Tunnel');
		expect(failure?.message).toContain('--tunnel-url');
	});

	it.each(['no address', 'odd addresses'])('gives up after a while with %s', async (mode) => {
		shortenTimeouts();
		const failure = await withTunnel(mode, async (tunnel) => void (await tunnel.untilItHasAnAddress()));

		expect(failure).toMatchObject({
			code: 'tunnel_timeout',
			message: expect.stringMatching(/^The tunnel got no address within 60 seconds\. The last lines it printed:\n/),
		});
	});

	it('gives up when it never connects', async () => {
		shortenTimeouts();
		const failure = await withTunnel('no connection', async (tunnel) => {
			await tunnel.untilItHasAnAddress();
			await tunnel.untilItIsConnected();
		});

		expect(failure).toMatchObject({
			code: 'tunnel_timeout',
			message: expect.stringContaining("didn't connect within 60 seconds"),
		});
	});
});
