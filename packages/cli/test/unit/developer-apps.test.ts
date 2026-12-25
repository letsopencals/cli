import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiClient } from '../../src/api/api-client';
import { ApiError } from '../../src/api/api-error';
import {
	comparisonOf,
	createApp,
	deployConfig,
	listApps,
	listVersions,
	previewConfig,
	previewRestore,
	readDeveloperApp,
	restoreVersion,
	saveDevConfig,
} from '../../src/api/developer-apps';
import type { AppConfig } from '../../src/app-config/app-config';
import { withFileKeys } from '../../src/apps/explain-refusal';
import { Output } from '../../src/core/output';

const CONFIG: AppConfig = {
	name: 'Meeting Notes',
	description: null,
	appUrl: 'https://a.example',
	embedded: true,
	redirectUrls: [],
	complianceUrl: null,
	accessModes: ['store'],
	requestedKeys: ['orders.view'],
	extensions: [{ handle: 'note', target: 'order.details.action', title: 'Note', path: '/note', size: 'large' }],
	webhooks: null,
};
const SUMMARY = { id: 'app-1', name: 'Meeting Notes', handle: 'meeting-notes', clientId: 'oc_client_1', currentVersion: 3 };
const APP = { ...SUMMARY, fingerprint: 'f1', installCount: 2, config: CONFIG };
const COMPARISON = {
	fingerprint: 'f2',
	fromVersion: 3,
	changes: [{ field: 'name', kind: 'changed', before: 'A', after: 'B', effect: { code: 'needs_approval', stores: 2 } }],
	removals: 0,
	blocked: [{ code: 'x', message: 'No' }],
	dashboardEdits: [{ version: 3, fields: ['name'], authorName: null, createdAt: '2026-12-01T00:00:00.000Z' }],
	leftAlone: ['webhooks'],
};
const SENT_VERSION = {
	number: 4,
	source: 'cli',
	author: { name: 'Anna' },
	isSupport: false,
	message: null,
	commit: 'abc',
	restoredFrom: null,
	createdAt: '2026-12-01T00:00:00.000Z',
	isCurrent: true,
	changedFields: ['name'],
};
const { author: _author, ...VERSION_FIELDS } = SENT_VERSION;
const VERSION = { ...VERSION_FIELDS, authorName: 'Anna' };

const closers: (() => void)[] = [];
afterEach(() => closers.splice(0).forEach((close) => close()));

/** A server with one answer, and the last request it got. */
async function answering(status: number, body: unknown) {
	const seen: { route?: string; body?: unknown } = {};
	const server = createServer(async (request, response) => {
		let text = '';
		for await (const part of request) text += part;
		Object.assign(seen, { route: `${request.method} ${request.url}`, body: text ? JSON.parse(text) : undefined });
		response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ...(body as object), later: 1 }));
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	closers.push(() => server.close());
	const printed: string[] = [];
	const stream = { write: (text: string) => printed.push(text) };
	const output = new Output(stream, stream, false);
	const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

	return { api: new ApiClient(origin, output), output, printed, seen };
}

describe('the routes of an app', () => {
	it('lists apps, also one without a handle, client id or version', async () => {
		const bare = { ...SUMMARY, handle: null, clientId: null, currentVersion: null };
		const { api, seen } = await answering(200, { data: [SUMMARY, bare] });

		expect(await listApps(api)).toEqual([SUMMARY, bare]);
		expect(seen.route).toBe('GET /cli/apps');
	});

	it('reads one app', async () => {
		const { api, seen } = await answering(200, APP);

		expect(await readDeveloperApp(api, 'a/b')).toEqual(APP);
		expect(seen.route).toBe('GET /cli/apps/a%2Fb');
	});

	it('creates an app, and its secrets can’t be printed any more', async () => {
		const secrets = { clientSecret: 'made-up-client-secret', webhookSecret: 'made-up-webhook-secret' };
		const { api, output, printed, seen } = await answering(201, { app: APP, ...secrets });

		expect(await createApp(api, output, { handle: 'meeting-notes', config: CONFIG })).toEqual({ app: APP, ...secrets });
		expect(seen).toEqual({ route: 'POST /cli/apps', body: { handle: 'meeting-notes', ...CONFIG } });
		output.message(`${secrets.clientSecret} ${secrets.webhookSecret}`);
		expect(printed).toEqual(['[hidden] [hidden]\n']);
	});

	it('refuses a secret that would add a line to a file', async () => {
		const { api, output } = await answering(201, { app: APP, clientSecret: 'a\nNODE_OPTIONS=x', webhookSecret: 'b' });

		await expect(createApp(api, output, { handle: 'a', config: CONFIG })).rejects.toMatchObject({ code: 'unexpected_answer' });
	});

	it('previews and deploys', async () => {
		const preview = await answering(200, COMPARISON);
		const sent = { schema: 1, config: CONFIG, pulledVersion: 3 };
		expect(await previewConfig(preview.api, 'app-1', sent)).toEqual(COMPARISON);
		expect(preview.seen).toEqual({ route: 'POST /cli/apps/app-1/config/preview', body: sent });

		const request = { ...sent, fingerprint: 'f2', allowDeletes: true, message: 'why' };
		const deploy = await answering(201, { version: SENT_VERSION, comparison: COMPARISON });
		expect(await deployConfig(deploy.api, 'app-1', request)).toEqual({ version: VERSION, comparison: COMPARISON });
		expect(deploy.seen).toEqual({ route: 'POST /cli/apps/app-1/config/deploy', body: request });

		const unchanged = await answering(200, { version: null, comparison: COMPARISON });
		expect((await deployConfig(unchanged.api, 'app-1', request)).version).toBeNull();
	});

	it('saves the dev configuration without a pulled version', async () => {
		const { api, seen } = await answering(200, { fingerprint: 'f3', comparison: COMPARISON });

		expect(await saveDevConfig(api, 'app-1', { schema: 1, config: CONFIG, pulledVersion: 3 })).toEqual({
			fingerprint: 'f3',
			comparison: COMPARISON,
		});
		expect(seen).toEqual({ route: 'PUT /cli/apps/app-1/dev-config', body: { schema: 1, config: CONFIG } });
	});

	it('lists versions a page at a time', async () => {
		const { api, seen } = await answering(200, {
			data: [SENT_VERSION, { ...SENT_VERSION, author: null }],
			meta: { nextCursor: 'n&1' },
		});

		expect(await listVersions(api, 'app-1', 'c&1')).toEqual({
			versions: [VERSION, { ...VERSION, authorName: null }],
			nextCursor: 'n&1',
		});
		expect(seen.route).toBe('GET /cli/apps/app-1/versions?cursor=c%261');
	});

	it('previews and restores an earlier version', async () => {
		const preview = await answering(200, COMPARISON);
		expect(await previewRestore(preview.api, 'app-1', 2, { keepPermissions: true })).toEqual(COMPARISON);
		expect(preview.seen).toEqual({
			route: 'POST /cli/apps/app-1/versions/2/restore/preview',
			body: { keepPermissions: true },
		});

		const restore = await answering(201, { version: SENT_VERSION, comparison: COMPARISON });
		const request = { fingerprint: 'f2', keepPermissions: false };
		expect((await restoreVersion(restore.api, 'app-1', 2, request)).version).toEqual(VERSION);
		expect(restore.seen).toEqual({ route: 'POST /cli/apps/app-1/versions/2/restore', body: request });
	});

	it.each([
		{ ...APP, installCount: '2' },
		{ ...APP, config: { ...CONFIG, embedded: 'yes' } },
		{ ...APP, config: { ...CONFIG, accessModes: ['all'] } },
		{ ...APP, config: { ...CONFIG, extensions: [{}] } },
		{ ...APP, config: undefined },
	])('refuses an answer in another shape (%#)', async (body) => {
		const { api } = await answering(200, body);

		await expect(readDeveloperApp(api, 'app-1')).rejects.toMatchObject({ code: 'unexpected_answer' });
	});
});

describe('a refusal', () => {
	const refused = async (status: number, body: object) => {
		const { api } = await answering(status, { statusCode: status, message: 'Refused', ...body });

		return (await previewConfig(api, 'app-1', { schema: 1, config: CONFIG }).catch((error) => error)) as ApiError;
	};

	it('comes with the new comparison', async () => {
		const error = await refused(409, { code: 'config_changed', comparison: COMPARISON });

		expect(error).toBeInstanceOf(ApiError);
		expect(error).toMatchObject({ code: 'config_changed', status: 409 });
		expect(comparisonOf(error)).toEqual(COMPARISON);
		expect(comparisonOf(await refused(409, { code: 'other' }))).toBeNull();
	});

	it.each<[string, object, string]>([
		['a field', { errors: [{ property: 'config.redirectUrls', messages: ['must be short'] }] }, 'redirect_urls: must be short'],
		['a list item', { errors: [{ property: 'extensions.0.path', messages: ['a', 'b'] }] }, 'extensions[0].path: a. b'],
		[
			'an extension',
			{ code: 'extensions_invalid', details: [{ index: 1, field: 'title', reason: 'too_long' }] },
			'extensions[1].title: is too long',
		],
		['a permission', { code: 'UNKNOWN_PERMISSION', keys: ['x.y'] }, 'access.permissions: Refused: x.y'],
		['an address', { code: 'INVALID_REDIRECT_URL', urls: ['http://a'] }, 'redirect_urls: Refused: http://a'],
		['webhooks', { code: 'webhooks_not_supported' }, 'webhooks: Refused'],
	])('of %s is told with the file’s keys', async (_title, body, line) => {
		const error = withFileKeys(await refused(400, body), 'opencals.app.toml');

		expect(error).toMatchObject({
			code: 'invalid_config',
			exitCode: 2,
			message: `opencals.app.toml isn't valid:\n  ${line}`,
		});
	});

	it('about anything else stays as it is', async () => {
		for (const error of [await refused(400, { code: 'other' }), await refused(409, { code: 'APP_LIMIT' }), new Error('x')]) {
			expect(withFileKeys(error, 'opencals.app.toml')).toBe(error);
		}
	});
});
