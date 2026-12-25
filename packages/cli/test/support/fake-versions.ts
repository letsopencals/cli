import { createHash } from 'node:crypto';
import type { AppConfig, AppConfigChange, AppConfigField } from '../../src/app-config/app-config';
import type { JsonValue } from '../../src/core/json';
import { APP_NOT_FOUND, PERMISSIONS, refusal, WRONG_KIND, type FakeApp } from './fake-apps';
import type { Answer, Login } from './fake-opencals';

export interface FakeVersion {
	number: number;
	source: 'dashboard' | 'cli' | 'ci' | 'unrecorded';
	/** Null for somebody who isn't in the organization any more. */
	authorName: string | null;
	message: string | null;
	commit: string | null;
	restoredFrom: number | null;
	createdAt: string;
	config: AppConfig;
}

const FIELDS: AppConfigField[] = [
	'name',
	'description',
	'appUrl',
	'embedded',
	'redirectUrls',
	'complianceUrl',
	'accessModes',
	'requestedKeys',
	'extensions',
	'webhooks',
];
const PAGE_SIZE = 20;
const MOST_INSTALLS = 500;
const FIRST_VERSION_AT = Date.parse('2026-11-01T09:30:00.000Z');
const HOUR_MS = 3_600_000;

type ComparedConfig = {
	fingerprint: string;
	fromVersion: number | null;
	changes: AppConfigChange[];
	removals: number;
	blocked: { code: string; field?: string; message: string }[];
	dashboardEdits: { version: number; fields: string[]; authorName: string | null; createdAt: string }[];
	leftAlone: string[];
};

interface DeployBody {
	config: AppConfig;
	fingerprint: string;
	pulledVersion?: number;
	allowDeletes?: boolean;
	overwriteDashboardEdits?: boolean;
	message?: string;
	commit?: string;
}

export function fingerprintOf(config: AppConfig): string {
	const values = FIELDS.map((field) => config[field]);

	return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

/** Records the app's configuration as its next version. */
export function saveVersion(app: FakeApp, version: Partial<FakeVersion> & Pick<FakeVersion, 'source'>): FakeVersion {
	const number = (app.currentVersion ?? 0) + 1;
	const saved: FakeVersion = {
		number,
		authorName: version.source === 'unrecorded' ? null : 'Anna Example',
		message: null,
		commit: null,
		restoredFrom: null,
		createdAt: new Date(FIRST_VERSION_AT + number * HOUR_MS).toISOString(),
		...version,
		config: structuredClone(app.config),
	};
	app.versions.push(saved);
	app.currentVersion = number;

	return saved;
}

/** The routes that compare, deploy and go back. `route` is what follows the app's id. */
export function answerVersionRoute(route: string, body: string, app: FakeApp, login: Login): Answer | undefined {
	const sent = body ? JSON.parse(body) : {};

	if (route === 'POST /config/preview') {
		return refusalOfSent(sent) ?? { status: 200, body: compare(app, targetOf(sent.config), sent.pulledVersion ?? 0) };
	}
	if (route === 'POST /config/deploy') return refusalOfSent(sent) ?? deploy(app, sent, login);

	const [, cursor] = /^GET \/versions(?:\?cursor=(\d+))?$/.exec(route) ?? [];
	if (route.startsWith('GET /versions')) return { status: 200, body: pageOf(app, cursor ? Number(cursor) : Infinity) };

	const [, number, isPreview] = /^POST \/versions\/(\d+)\/restore(\/preview)?$/.exec(route) ?? [];
	if (number === undefined) return undefined;
	if (login.kind !== 'cli') return WRONG_KIND;
	const version = app.versions.find((candidate) => candidate.number === Number(number));
	if (!version) return APP_NOT_FOUND;

	const { target, leftAlone } = restorable(app, version, Boolean(sent.keepPermissions));
	const comparison = { ...compare(app, target, Infinity), leftAlone };
	if (isPreview) return { status: 200, body: comparison };
	if (sent.fingerprint !== comparison.fingerprint) return configChanged(comparison);

	return apply(app, target, comparison, { source: 'cli', restoredFrom: version.number });
}

function refusalOfSent({ schema, config }: { schema: number; config: AppConfig }): Answer | undefined {
	if (schema !== 1) {
		const message = "The configuration file's schema is not supported; the latest one is 1";

		return refusal(400, 'config_schema_unsupported', message, { latest: 1 });
	}
	const unknown = Object.keys(config).filter((field) => !FIELDS.includes(field as AppConfigField));
	if (unknown.length > 0) {
		const errors = [{ property: 'config', messages: [`config has unknown fields: ${unknown.join(', ')}`] }];

		return { status: 400, body: { message: 'Invalid input. Please check your form fields.', statusCode: 400, errors } };
	}

	return undefined;
}

/** In the order of the real one: a change since the preview, a broken rule, dashboard edits, removals. */
function deploy(app: FakeApp, sent: DeployBody, login: Login): Answer {
	const { config, fingerprint, pulledVersion, allowDeletes, overwriteDashboardEdits, message, commit } = sent;
	const target = targetOf(config);
	const comparison = compare(app, target, pulledVersion ?? 0);
	const [blocked] = comparison.blocked;

	if (fingerprint !== comparison.fingerprint) return configChanged(comparison);
	if (blocked) return refusal(blocked.code === 'too_many_installs' ? 409 : 400, blocked.code, blocked.message);
	if (comparison.dashboardEdits.length > 0 && !overwriteDashboardEdits) {
		return refusal(409, 'dashboard_edits_found', 'This deploy would undo changes made in the dashboard', { comparison });
	}
	if (comparison.removals > 0 && !allowDeletes) {
		const text = 'This deploy removes settings of the app, which was not confirmed';

		return refusal(409, 'deletes_not_allowed', text, { comparison });
	}

	const author = login.kind === 'deploy' ? ({ source: 'ci', authorName: 'CI' } as const) : ({ source: 'cli' } as const);

	return apply(app, target, comparison, { ...author, message: message ?? null, commit: commit ?? null });
}

function configChanged(comparison: ComparedConfig): Answer {
	const message = 'The app was changed meanwhile. Load it again and check your changes';

	return refusal(409, 'config_changed', message, { comparison });
}

function apply(
	app: FakeApp,
	target: AppConfig,
	comparison: ComparedConfig,
	version: Pick<FakeVersion, 'source'> & Partial<FakeVersion>,
): Answer {
	if (comparison.changes.length === 0) return { status: 200, body: { version: null, comparison } };
	const last = app.versions.at(-1);
	if (!last || fingerprintOf(last.config) !== fingerprintOf(app.config)) saveVersion(app, { source: 'unrecorded' });

	app.config = structuredClone(target);
	app.name = target.name;
	const saved = saveVersion(app, version);

	return { status: 201, body: { version: viewOf(app, saved), comparison } };
}

/** The configuration as it would be stored: permissions with the ones they bring along. */
function targetOf(config: AppConfig): AppConfig {
	const keys = config.requestedKeys.flatMap((key) => [key, ...(PERMISSIONS[key] ?? [])]);

	return { ...config, requestedKeys: [...new Set(keys)].sort() };
}

function restorable(app: FakeApp, { config }: FakeVersion, keepsPermissions: boolean) {
	if (keepsPermissions) {
		return { target: { ...config, requestedKeys: app.config.requestedKeys }, leftAlone: [] };
	}
	const isRetired = (key: string) => !(key in PERMISSIONS) && !app.config.requestedKeys.includes(key);

	return {
		target: { ...config, requestedKeys: config.requestedKeys.filter((key) => !isRetired(key)) },
		leftAlone: config.requestedKeys.filter(isRetired),
	};
}

function compare(app: FakeApp, target: AppConfig, pulledVersion: number): ComparedConfig {
	const changes = FIELDS.flatMap((field) => changesOf(field, app.config[field], target[field], app.installCount));
	const differing = new Set(changes.map(({ field }) => field));

	return {
		fingerprint: fingerprintOf(app.config),
		fromVersion: app.currentVersion,
		changes,
		removals: changes.filter(({ kind }) => kind === 'removed').length,
		blocked: blockedOf(app, changes),
		dashboardEdits: dashboardEditsOf(app, differing, pulledVersion),
		leftAlone: [],
	};
}

function changesOf(field: AppConfigField, before: JsonValue, after: JsonValue, stores: number): AppConfigChange[] {
	if (JSON.stringify(before) === JSON.stringify(after)) return [];

	if (!['redirectUrls', 'accessModes', 'requestedKeys', 'extensions', 'webhooks'].includes(field)) {
		const isRemoved = after === null || after === false;

		return [{ field, kind: isRemoved ? 'removed' : before === null ? 'added' : 'changed', before, after }];
	}

	const [from, to] = [itemsOf(before), itemsOf(after)];
	const effectOf = (kind: 'added' | 'removed') => {
		if (field !== 'requestedKeys' && field !== 'accessModes') return {};
		const removed = field === 'requestedKeys' ? 'removed_from_stores' : 'access_kept';

		return { effect: { code: kind === 'added' ? 'needs_approval' : removed, stores } };
	};
	const changes: AppConfigChange[] = [];
	for (const [key, item] of from) {
		if (!to.has(key)) changes.push({ field, kind: 'removed', key, before: item, ...effectOf('removed') });
	}
	for (const [key, item] of to) {
		if (!from.has(key)) changes.push({ field, kind: 'added', key, after: item, ...effectOf('added') });
		else if (JSON.stringify(from.get(key)) !== JSON.stringify(item)) {
			changes.push({ field, kind: 'changed', key, before: from.get(key) as JsonValue, after: item });
		}
	}

	return changes.length > 0 ? changes : [{ field, kind: 'changed', before: [...from.keys()], after: [...to.keys()] }];
}

function itemsOf(list: JsonValue): Map<string, JsonValue> {
	const items = Array.isArray(list) ? list : [];

	return new Map(items.map((item) => [typeof item === 'string' ? item : String((item as { handle: string }).handle), item]));
}

function blockedOf({ installCount }: FakeApp, changes: AppConfigChange[]): ComparedConfig['blocked'] {
	const keys = changes.filter(({ field }) => field === 'requestedKeys');
	const isUnknown = keys.some(({ kind, key = '' }) => kind === 'added' && !(key in PERMISSIONS));
	const isTooMany = installCount > MOST_INSTALLS && keys.some(({ kind }) => kind === 'removed');

	return [
		...(isUnknown ? [{ code: 'UNKNOWN_PERMISSION', field: 'requestedKeys', message: 'Unknown permission keys' }] : []),
		...(isTooMany
			? [
					{
						code: 'too_many_installs',
						field: 'requestedKeys',
						message: `A deploy can take permissions from at most ${MOST_INSTALLS} stores at once`,
					},
				]
			: []),
	];
}

function dashboardEditsOf(app: FakeApp, differing: Set<string>, pulledVersion: number): ComparedConfig['dashboardEdits'] {
	const deploys = app.versions.filter(({ source, restoredFrom }) => /^(cli|ci)$/.test(source) && restoredFrom === null);
	const pulled = pulledVersion > (app.currentVersion ?? 0) && pulledVersion !== Infinity ? 0 : pulledVersion;
	const known = Math.max(deploys.at(-1)?.number ?? 0, pulled);

	return app.versions.flatMap(({ number, source, restoredFrom, authorName, createdAt, config }) => {
		const previous = app.versions[number - 2];
		if (number <= known || !previous || !(source === 'dashboard' || restoredFrom !== null)) return [];
		const fields = changedFields(previous.config, config).filter((field) => differing.has(field));

		return fields.length > 0 ? [{ version: number, fields, authorName, createdAt }] : [];
	});
}

function changedFields(before: AppConfig, after: AppConfig): AppConfigField[] {
	return FIELDS.filter((field) => JSON.stringify(before[field]) !== JSON.stringify(after[field]));
}

function pageOf(app: FakeApp, before: number) {
	const older = app.versions.filter(({ number }) => number < before).reverse();
	const shown = older.slice(0, PAGE_SIZE);
	const hasMore = older.length > shown.length;

	return {
		data: shown.map((version) => viewOf(app, version)),
		meta: { nextCursor: hasMore ? String(shown.at(-1)?.number) : null },
	};
}

function viewOf(app: FakeApp, { config, authorName, ...version }: FakeVersion) {
	const previous = app.versions[version.number - 2];

	return {
		...version,
		author: authorName === null ? null : { name: authorName },
		isSupport: false,
		isCurrent: version.number === app.currentVersion && fingerprintOf(config) === fingerprintOf(app.config),
		changedFields: previous ? changedFields(previous.config, config) : [],
	};
}
