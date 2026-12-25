import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { untilNameIsPublic } from '../../src/dev/public-name';

/** The zone's own server, and every question with the servers it went to. */
const dns = vi.hoisted(() => ({
	isBlocked: false,
	unknownFor: 0,
	asked: [] as string[],
}));

vi.mock('node:dns/promises', () => ({
	Resolver: class {
		private servers = 'usual';
		setServers(servers: string[]) {
			this.servers = servers.join();
		}
		async resolveNs(zone: string) {
			dns.asked.push(`${this.servers}: ${zone}`);
			if (dns.isBlocked) throw new Error('ETIMEOUT');

			return ['ns.example.com'];
		}
		async resolve4(name: string) {
			dns.asked.push(`${this.servers}: ${name}`);
			if (name === 'ns.example.com') return ['192.0.2.1'];
			if (dns.unknownFor-- > 0) throw new Error('ENOTFOUND');

			return ['192.0.2.2'];
		}
	},
}));

describe('untilNameIsPublic', () => {
	const NAME = 'some-name.example.com';
	beforeEach(() => Object.assign(dns, { isBlocked: false, unknownFor: 0, asked: [] }));
	afterEach(() => vi.restoreAllMocks());

	it('asks the zone’s own servers until they know the name, and nobody else', async () => {
		dns.unknownFor = 2;
		await untilNameIsPublic(NAME, 'example.com', new AbortController().signal);

		expect(dns.asked).toEqual([
			'usual: example.com',
			'usual: ns.example.com',
			...Array.from({ length: 3 }, () => `192.0.2.1: ${NAME}`),
		]);
	});

	it('goes on after a while when they can’t be asked', async () => {
		dns.isBlocked = true;
		let now = 0;
		vi.spyOn(performance, 'now').mockImplementation(() => (now += 6_000));
		await untilNameIsPublic(NAME, 'example.com', new AbortController().signal);

		expect(dns.asked).not.toContain(`usual: ${NAME}`);
	});

	it('ends when it is stopped', async () => {
		dns.unknownFor = Infinity;
		const stop = new AbortController();
		const waiting = untilNameIsPublic(NAME, 'example.com', stop.signal);
		stop.abort();

		await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
	});
});
