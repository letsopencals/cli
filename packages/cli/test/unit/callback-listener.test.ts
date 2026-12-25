import { createHash } from 'node:crypto';
import { connect } from 'node:net';
import { networkInterfaces } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CallbackListener } from '../../src/login/callback-listener';
import { visit } from '../support/cli-run';

const STATE = 's'.repeat(43);
const CODE = 'c'.repeat(43);

describe('CallbackListener', () => {
	const onForeignAnswer = vi.fn();
	let listener: CallbackListener;
	let settled: unknown;

	beforeEach(async () => {
		settled = undefined;
		onForeignAnswer.mockReset();
		listener = await CallbackListener.start({ port: 0, state: STATE, onForeignAnswer });
		void listener.answer.then((answer) => (settled = answer));
	});
	afterEach(() => listener.close());

	const at = (path: string) => new URL(`http://127.0.0.1:${listener.port}${path}`);
	const callback = (query: string) => at(`/callback?${query}`);

	it('takes the code, moves to an address without it and shows a page', async () => {
		const moved = await visit(callback(`code=${CODE}&state=${STATE}`));

		expect(moved).toMatchObject({ status: 303, location: '/approved', text: '' });
		expect(await listener.answer).toEqual({ kind: 'approved', code: CODE });

		const page = await visit(at('/approved'));
		expect(page.status).toBe(200);
		expect(page.text).toContain('Go back to your terminal');
		expect(page.text).not.toMatch(/src=|href=|<script|<link|@import|url\((?!#)/);
	});

	it('takes a cancel', async () => {
		expect(await visit(callback(`error=access_denied&state=${STATE}`))).toMatchObject({ location: '/cancelled' });
		expect(await listener.answer).toEqual({ kind: 'cancelled' });
		expect((await visit(at('/cancelled'))).text).toContain('Sign-in cancelled');
	});

	it('allows its own style and nothing else', async () => {
		await visit(callback(`code=${CODE}&state=${STATE}`));
		const { headers, text } = await visit(at('/approved'));

		const style = /<style>([\s\S]*)<\/style>/.exec(text)?.[1] ?? '';
		const hash = createHash('sha256').update(style).digest('base64');
		expect(style).not.toBe('');
		expect(headers['content-security-policy']).toBe(
			`default-src 'none'; style-src 'sha256-${hash}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
		);
		expect(text).not.toContain(' style="');
	});

	it('sends no-store, no-referrer and no CORS with everything', async () => {
		const pages = [
			await visit(at('/')),
			await visit(callback(`code=${CODE}&state=${STATE}`), { headers: { origin: 'https://example.com' } }),
			await visit(at('/approved')),
		];

		for (const { headers } of pages) {
			expect(headers).toMatchObject({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
			expect(headers['content-security-policy']).toContain("default-src 'none'");
			expect(Object.keys(headers).filter((name) => name.startsWith('access-control'))).toEqual([]);
		}
	});

	it.each([
		['another path', () => visit(at(`/other?code=${CODE}&state=${STATE}`))],
		['a path below it', () => visit(at(`/callback/?code=${CODE}&state=${STATE}`))],
		['the favicon', () => visit(at('/favicon.ico'))],
		['the last page before an answer', () => visit(at('/approved'))],
		['a POST', () => visit(callback(`code=${CODE}&state=${STATE}`), { method: 'POST' })],
		['a preflight', () => visit(callback(`code=${CODE}&state=${STATE}`), { method: 'OPTIONS' })],
		[
			'another host',
			() => visit(callback(`code=${CODE}&state=${STATE}`), { headers: { host: 'evil.example.com' } }),
		],
		[
			'localhost as the host',
			() => visit(callback(`code=${CODE}&state=${STATE}`), { headers: { host: `localhost:${listener.port}` } }),
		],
		[
			'the host without the port',
			() => visit(callback(`code=${CODE}&state=${STATE}`), { headers: { host: '127.0.0.1' } }),
		],
		['no state', () => visit(callback(`code=${CODE}`))],
		['another state', () => visit(callback(`code=${CODE}&state=${'x'.repeat(43)}`))],
		['a state given twice', () => visit(callback(`code=${CODE}&state=${STATE}&state=${STATE}`))],
		['a cancel with another state', () => visit(callback(`error=access_denied&state=${'x'.repeat(43)}`))],
		['no code', () => visit(callback(`state=${STATE}`))],
		['a code that is not one', () => visit(callback(`code=short&state=${STATE}`))],
		['a code given twice', () => visit(callback(`code=${CODE}&code=${CODE}&state=${STATE}`))],
	])('answers 404 to %s and keeps waiting', async (_what, send) => {
		const page = await send();
		await new Promise((resolve) => setImmediate(resolve));

		expect(page).toMatchObject({ status: 404, text: '' });
		expect(settled).toBeUndefined();

		await visit(callback(`code=${CODE}&state=${STATE}`));
		expect(await listener.answer).toEqual({ kind: 'approved', code: CODE });
		await visit(at('/approved'));
	});

	it('reports an answer that belongs to another sign-in', async () => {
		await visit(callback(`code=${CODE}&state=${'x'.repeat(43)}`));

		expect(onForeignAnswer).toHaveBeenCalledTimes(1);
	});

	it('takes only the first answer', async () => {
		await visit(callback(`code=${CODE}&state=${STATE}`));
		const second = await visit(callback(`code=${'d'.repeat(43)}&state=${STATE}`));

		expect(second.status).toBe(404);
		expect(await listener.answer).toEqual({ kind: 'approved', code: CODE });
		await visit(at('/approved'));
	});

	it('listens on this computer only', async () => {
		const outside = Object.values(networkInterfaces())
			.flat()
			.find((address) => address?.internal === false && address.family === 'IPv4');
		if (!outside) return;

		const isReached = await new Promise((resolve) => {
			const socket = connect(listener.port, outside.address, () => resolve(true));
			socket.on('error', () => resolve(false));
			socket.setTimeout(1000, () => resolve(false));
		});
		expect(isReached).toBe(false);
	});

	it('stops listening when closed', async () => {
		await listener.close();

		await expect(visit(at('/callback'))).rejects.toThrow(/ECONNREFUSED/);
	});
});
