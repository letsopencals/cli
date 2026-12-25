import type { Output } from '../core/output';
import type { DevServer } from './dev-server';
import type { PublicAddress } from './public-address';

/**
 * Waits for the dev server and the tunnel at the same time, so that a tunnel that doesn't connect is told at once. The
 * steps follow each other.
 */
export async function untilAppAnswers(
	devServer: DevServer,
	address: Pick<PublicAddress, 'untilItIsConnected'>,
	output: Output,
): Promise<void> {
	const connected = address.untilItIsConnected();
	const both = (async () => {
		await output.step({ doing: 'Starting the dev server', done: 'Started the dev server' }, () =>
			devServer.untilItAnswers(),
		);
		await output.step({ doing: "Waiting until the tunnel's address works" }, () => connected);
	})();

	await Promise.race([both, connected.then(() => both)]);
}
