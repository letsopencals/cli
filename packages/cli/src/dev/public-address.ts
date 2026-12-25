import { urlProblem } from '../app-config/addresses';
import { UsageError } from '../core/cli-error';
import type { Output } from '../core/output';
import { cloudflaredBuild } from './cloudflared-release';
import { installCloudflared } from './install-cloudflared';
import { cacheFolder } from './private-folder';
import type { RunningPrograms } from './run-until-stopped';
import { startTunnel } from './tunnel';

export interface PublicAddress {
	origin: string;
	/** After this the address can be opened, once the dev server runs. */
	untilItIsConnected(): Promise<void>;
}

/** The value itself stays out of the messages: an address can hold a password. */
export function readTunnelOption(value: string | undefined): string | undefined {
	if (value === undefined) return undefined;

	const url = URL.canParse(value) ? new URL(value) : undefined;
	const isOrigin = url && value.replace(/\/$/, '').toLowerCase() === url.origin;
	if (!isOrigin || url.protocol !== 'https:' || urlProblem(url.origin)) {
		throw new UsageError('--tunnel-url must be an https address without a path, like https://my-tunnel.example.com.');
	}

	return url.origin;
}

/** The person's own tunnel, or a new one for this run. */
export async function openPublicAddress(
	programs: RunningPrograms,
	{ ownTunnel, port, environment, output }: {
		ownTunnel: string | undefined;
		port: number;
		environment: NodeJS.ProcessEnv;
		output: Output;
	},
): Promise<PublicAddress> {
	if (ownTunnel) return { origin: ownTunnel, untilItIsConnected: async () => undefined };

	const cloudflared = await installCloudflared({
		build: cloudflaredBuild(process.platform, process.arch),
		folder: cacheFolder(process.platform, environment),
		output,
		stop: programs.stop,
	});
	const step = { doing: 'Opening a tunnel', plain: 'Opening a tunnel to this computer.', done: 'Opened a tunnel' };

	return output.step(step, async () => {
		const tunnel = startTunnel(programs, cloudflared, port);

		return { origin: await tunnel.untilItHasAnAddress(), untilItIsConnected: tunnel.untilItIsConnected };
	});
}
