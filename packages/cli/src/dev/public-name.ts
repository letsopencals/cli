import { Resolver } from 'node:dns/promises';
import { setTimeout as wait } from 'node:timers/promises';

const LONGEST_WAIT_MS = 15_000;
const LOOK_EVERY_MS = 500;
const QUERY_TIMEOUT_MS = 1_000;

/**
 * Waits until a new name in `zone` can be looked up, which takes a few seconds after it was handed out. Whoever looks
 * too early is told that there is no such name, and their computer remembers that for a while. So this asks the zone's
 * own name servers, and never the resolver that the browser will use. Where a network lets nobody ask them, it goes on
 * after the longest wait.
 */
export async function untilNameIsPublic(name: string, zone: string, stop: AbortSignal): Promise<void> {
	const giveUpAt = performance.now() + LONGEST_WAIT_MS;
	let ownServers: Resolver | undefined;

	while (performance.now() < giveUpAt) {
		stop.throwIfAborted();
		ownServers ??= await nameServersOf(zone).catch(() => undefined);
		const addresses = await ownServers?.resolve4(name).catch(() => []);
		if (addresses && addresses.length > 0) return;

		await wait(LOOK_EVERY_MS, undefined, { signal: stop });
	}
}

async function nameServersOf(zone: string): Promise<Resolver> {
	const usual = new Resolver({ timeout: QUERY_TIMEOUT_MS, tries: 1 });
	const names = await usual.resolveNs(zone);
	const addresses = await Promise.all(names.map((name) => usual.resolve4(name)));

	const own = new Resolver({ timeout: QUERY_TIMEOUT_MS, tries: 1 });
	own.setServers(addresses.flat());

	return own;
}
