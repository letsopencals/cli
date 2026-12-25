import { connect } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import { CliError } from '../core/cli-error';

/** What `localhost` can mean. Next.js listens on both, Vite on one of them. */
const LOOPBACK_ADDRESSES = ['127.0.0.1', '::1'];
const CONNECT_TIMEOUT_MS = 1_000;
const TRY_EVERY_MS = 100;

export async function assertPortFree(port: number): Promise<void> {
	if (!(await isPortAnswering(port))) return;

	throw new CliError(
		'port_in_use',
		`Port ${port} is already in use. Stop the program that uses it, or set another port under [dev] in the app's file.`,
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
