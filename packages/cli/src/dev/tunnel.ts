import { devNull } from 'node:os';
import { dirname } from 'node:path';
import { childEnvironment } from '../credentials/child-environment';
import { untilNameIsPublic } from './public-name';
import type { RunningPrograms } from './run-until-stopped';
import { settlesWithin } from './settles-within';

const TIMEOUT_MS = 60_000;
const ZONE = 'trycloudflare.com';

/** Cloudflare's own `api` address turns up in error messages. */
const PUBLIC_ADDRESS = /(?<![^\s|])https:\/\/(?!api\.)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.trycloudflare\.com(?![^\s|])/;
const CONNECTED = /\bRegistered tunnel connection\b/;

/** cloudflared takes most of its options from the environment too, a token and another address among them. */
const CLOUDFLARED_SETTING = /^(TUNNEL_.*|NO_AUTOUPDATE|NO_TLS_VERIFY)$/i;

export interface Tunnel {
	/** `https://<name>.trycloudflare.com`, known before anything can be reached there. */
	untilItHasAnAddress(): Promise<string>;
	/** After this the address can be opened, and reaches the port. */
	untilItIsConnected(): Promise<void>;
}

/** Opens a Cloudflare quick tunnel to a port of this computer. It needs no account. */
export function startTunnel(programs: RunningPrograms, cloudflared: string, port: number): Tunnel {
	let resolveAddress!: (address: string) => void;
	let resolveConnected!: () => void;
	const address = new Promise<string>((resolve) => (resolveAddress = resolve));
	const connected = new Promise<void>((resolve) => (resolveConnected = resolve));

	const program = programs.start({
		name: 'The tunnel',
		label: 'cloudflared',
		program: cloudflared,
		args: tunnelArguments(port),
		folder: dirname(cloudflared),
		environment: withoutCloudflaredSettings(childEnvironment()),
		advice: 'Try again, or run a tunnel of your own and give its address with --tunnel-url.',
		onLine(line) {
			const [found] = PUBLIC_ADDRESS.exec(line) ?? [];
			if (found) resolveAddress(found);
			if (CONNECTED.test(line)) resolveConnected();
		},
	});

	async function within<Result>(result: Promise<Result>, missing: string): Promise<Result> {
		if (await settlesWithin(result, TIMEOUT_MS)) return result;

		throw program.failure('tunnel_timeout', `${missing} within ${TIMEOUT_MS / 1000} seconds`);
	}

	return {
		untilItHasAnAddress: () => within(address, 'got no address'),
		async untilItIsConnected() {
			await within(connected, "didn't connect");
			await untilNameIsPublic(new URL(await address).hostname, ZONE, programs.stop);
		},
	};
}

function tunnelArguments(port: number): string[] {
	return [
		'tunnel',
		// Instead of the person's own file, which can name another tunnel or turn quick tunnels off.
		'--config',
		devNull,
		'--no-autoupdate',
		// It waits this long for open requests when it is stopped, and a page with hot reload always has one.
		'--grace-period',
		'1s',
		// By name, so that it finds a server that listens on 127.0.0.1 or on ::1 only.
		'--url',
		`http://localhost:${port}`,
	];
}

function withoutCloudflaredSettings(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
	return Object.fromEntries(Object.entries(environment).filter(([name]) => !CLOUDFLARED_SETTING.test(name)));
}
