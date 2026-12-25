import { connect, createServer } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import { CliError } from '../core/cli-error';

/** What `localhost` can mean. Next.js listens on both, Vite on one of them. */
const LOOPBACK_ADDRESSES = ['127.0.0.1', '::1'];
const CONNECT_TIMEOUT_MS = 1_000;
const TRY_EVERY_MS = 100;
/** Five digits, which few programs use by default, and below the ports systems use for outgoing connections. */
const LOWEST_PICKED = 10_000;
const HIGHEST_PICKED = 32_767;
const MOST_TRIES = 50;

/** `advice` says what to do when it isn't. */
export async function assertPortFree(port: number, advice: string): Promise<void> {
	if (await isPortAnswering(port)) throw new CliError('port_in_use', `Port ${port} is already in use. ${advice}`);
}

/** A random port that is free on both addresses. */
export async function pickFreePort(): Promise<number> {
	for (let tries = 0; tries < MOST_TRIES; tries++) {
		const port = LOWEST_PICKED + Math.floor(Math.random() * (HIGHEST_PICKED - LOWEST_PICKED + 1));
		if (!(await isPortAnswering(port)) && (await canListenOn(port))) return port;
	}

	throw new CliError(
		'no_free_port',
		`No free port was found from ${LOWEST_PICKED} to ${HIGHEST_PICKED}. Set one with port under [dev] in the app's file.`,
	);
}

/** Resolves when something answers there. Rejects when `stop` is aborted. */
export async function untilPortAnswers(port: number, stop: AbortSignal): Promise<void> {
	while (!(await isPortAnswering(port))) await wait(TRY_EVERY_MS, undefined, { signal: stop });
}

async function isPortAnswering(port: number): Promise<boolean> {
	const answers = await Promise.all(LOOPBACK_ADDRESSES.map((address) => canConnect(address, port)));

	return answers.includes(true);
}

function canConnect(address: string, port: number): Promise<boolean> {
	return new Promise((resolve) => {
		const socket = connect(port, address);
		const finish = (isConnected: boolean) => {
			socket.destroy();
			resolve(isConnected);
		};
		socket.on('connect', () => finish(true));
		socket.on('error', () => finish(false));
		socket.setTimeout(CONNECT_TIMEOUT_MS, () => finish(false));
	});
}

/** Finds what a connection doesn't: ports that Windows keeps for itself, or that a program holds without listening. */
async function canListenOn(port: number): Promise<boolean> {
	for (const address of LOOPBACK_ADDRESSES) if (!(await canListen(address, port))) return false;

	return true;
}

function canListen(address: string, port: number): Promise<boolean> {
	return new Promise((resolve) => {
		const server = createServer();
		// A computer without IPv6 has no ::1, so nothing can be in the way there.
		server.on('error', ({ code }: NodeJS.ErrnoException) => resolve(code === 'EADDRNOTAVAIL' || code === 'EAFNOSUPPORT'));
		server.listen(port, address, () => server.close(() => resolve(true)));
	});
}
