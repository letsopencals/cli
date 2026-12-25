import type { AccessMode, AppConfig, AppConfigChange, AppExtension, AppWebhooks } from '../app-config/app-config';
import type { JsonValue } from '../core/json';
import type { Output } from '../core/output';
import type { ApiClient } from './api-client';
import { ApiError } from './api-error';
import {
	isRecord,
	numberOrNull,
	optionalText,
	requireBoolean,
	requireDate,
	requireList,
	requireNumber,
	requireRecord,
	requireText,
	textOrNull,
	unexpectedAnswer,
} from './response-reader';

export type DeveloperAppSummary = {
	id: string;
	name: string;
	handle: string | null;
	clientId: string | null;
	/** Null when no version was saved yet. */
	currentVersion: number | null;
};

export type DeveloperApp = DeveloperAppSummary & {
	/** Of the live configuration: it changes with every setting. */
	fingerprint: string;
	/** The stores that have the app now. */
	installCount: number;
	config: AppConfig;
};

export interface CreatedApp {
	app: DeveloperApp;
	clientSecret: string;
	webhookSecret: string;
}

/** A configuration, with the schema of its file and the version that was last pulled into it. */
export interface SentConfig {
	schema: number;
	config: AppConfig;
	pulledVersion?: number | null;
}

/** A version made in the dashboard, or by going back to an older one, that a deploy would undo in `fields`. */
export type DashboardEdit = {
	version: number;
	fields: string[];
	/** Null when the person isn't in the organization any more. */
	authorName: string | null;
	createdAt: string;
};

/** What a configuration would change in the live app. */
export type AppConfigComparison = {
	fingerprint: string;
	fromVersion: number | null;
	changes: AppConfigChange[];
	removals: number;
	/** The rules that don't let it through. */
	blocked: { code: string; field?: string; message: string }[];
	dashboardEdits: DashboardEdit[];
	/** Fields that stay as they are, and permissions that no longer exist. */
	leftAlone: string[];
};

export type AppVersion = {
	number: number;
	/** `dashboard`, `cli`, `ci`, or `unrecorded` for settings found live that no version had. */
	source: string;
	authorName: string | null;
	isSupport: boolean;
	message: string | null;
	commit: string | null;
	restoredFrom: number | null;
	createdAt: string;
	isCurrent: boolean;
	changedFields: string[];
};

/** `version` is null when the app already had the configuration. */
export interface AppliedConfig {
	version: AppVersion | null;
	comparison: AppConfigComparison;
}

export interface DeployRequest extends SentConfig {
	/** The comparison's, so that exactly what was shown is applied. */
	fingerprint: string;
	allowDeletes?: boolean;
	overwriteDashboardEdits?: boolean;
	message?: string;
	commit?: string;
}

/** The organization's apps, newest first. Needs a login. */
export async function listApps(api: ApiClient): Promise<DeveloperAppSummary[]> {
	const answer = requireRecord(await api.send({ method: 'GET', path: '/cli/apps' }));

	return requireList(answer.data, readSummary);
}

/** Needs a login. The secrets are answered only this once: they are hidden from all output before anything else. */
export async function createApp(
	api: ApiClient,
	output: Output,
	{ handle, config }: { handle: string; config: AppConfig },
): Promise<CreatedApp> {
	const answer = requireRecord(await api.send({ method: 'POST', path: '/cli/apps', body: { handle, ...config } }));
	const { clientSecret, webhookSecret } = answer;
	for (const secret of [clientSecret, webhookSecret]) if (optionalText(secret)) output.hide(String(secret));

	return { app: readApp(answer.app), clientSecret: readSecret(clientSecret), webhookSecret: readSecret(webhookSecret) };
}

export async function readDeveloperApp(api: ApiClient, appId: string): Promise<DeveloperApp> {
	return readApp(await api.send({ method: 'GET', path: appPath(appId) }));
}

/** What a deploy would change. Changes nothing. */
export async function previewConfig(api: ApiClient, appId: string, sent: SentConfig): Promise<AppConfigComparison> {
	return readComparison(await api.send({ method: 'POST', path: appPath(appId, '/config/preview'), body: sent }));
}

/** An answer lost on the way doesn't mean that nothing was deployed. */
export async function deployConfig(api: ApiClient, appId: string, request: DeployRequest): Promise<AppliedConfig> {
	return readApplied(await api.send({ method: 'POST', path: appPath(appId, '/config/deploy'), body: request }));
}

/** Points the app at a developer's computer, without making a version. Needs a login. */
export async function saveDevConfig(
	api: ApiClient,
	appId: string,
	{ schema, config }: SentConfig,
	stop?: AbortSignal,
): Promise<{ fingerprint: string; comparison: AppConfigComparison }> {
	const path = appPath(appId, '/dev-config');
	const answer = requireRecord(await api.send({ method: 'PUT', path, body: { schema, config }, stop }));

	return { fingerprint: requireText(answer.fingerprint), comparison: readComparison(answer.comparison) };
}

/** One page, newest first. `nextCursor` asks for the one after it, and is null on the last. */
export async function listVersions(
	api: ApiClient,
	appId: string,
	cursor?: string,
): Promise<{ versions: AppVersion[]; nextCursor: string | null }> {
	const query = cursor ? `?${new URLSearchParams({ cursor })}` : '';
	const answer = requireRecord(await api.send({ method: 'GET', path: appPath(appId, `/versions${query}`) }));

	return {
		versions: requireList(answer.data, readVersion),
		nextCursor: textOrNull(requireRecord(answer.meta).nextCursor),
	};
}

/** What going back to a version would change. Changes nothing. Needs a login. */
export async function previewRestore(
	api: ApiClient,
	appId: string,
	version: number,
	{ keepPermissions }: { keepPermissions: boolean },
): Promise<AppConfigComparison> {
	const path = appPath(appId, `/versions/${version}/restore/preview`);

	return readComparison(await api.send({ method: 'POST', path, body: { keepPermissions } }));
}

/** Makes a new version like an earlier one. Needs a login. */
export async function restoreVersion(
	api: ApiClient,
	appId: string,
	version: number,
	request: { keepPermissions: boolean; fingerprint: string },
): Promise<AppliedConfig> {
	const path = appPath(appId, `/versions/${version}/restore`);

	return readApplied(await api.send({ method: 'POST', path, body: request }));
}

/** The new comparison that `config_changed`, `dashboard_edits_found` and `deletes_not_allowed` come with. */
export function comparisonOf(error: ApiError): AppConfigComparison | null {
	return isRecord(error.body.comparison) ? readComparison(error.body.comparison) : null;
}

function appPath(appId: string, rest = ''): `/${string}` {
	return `/cli/apps/${encodeURIComponent(appId)}${rest}`;
}

function readSummary(value: unknown): DeveloperAppSummary {
	const { id, name, handle, clientId, currentVersion } = requireRecord(value);

	return {
		id: requireText(id),
		name: requireText(name),
		handle: textOrNull(handle),
		clientId: textOrNull(clientId),
		currentVersion: numberOrNull(currentVersion),
	};
}

function readApp(value: unknown): DeveloperApp {
	const { fingerprint, installCount, config } = requireRecord(value);

	return {
		...readSummary(value),
		fingerprint: requireText(fingerprint),
		installCount: requireNumber(installCount),
		config: readConfig(config),
	};
}

/** Secrets go into a file with one setting per line, so nothing else may come with them. */
function readSecret(value: unknown): string {
	const secret = requireText(value);
	if (!/^[\w.+/=-]+$/.test(secret)) throw unexpectedAnswer();

	return secret;
}

function readConfig(value: unknown): AppConfig {
	const config = requireRecord(value);

	return {
		name: requireText(config.name),
		description: textOrNull(config.description),
		appUrl: textOrNull(config.appUrl),
		embedded: requireBoolean(config.embedded),
		redirectUrls: requireList(config.redirectUrls, requireText),
		complianceUrl: textOrNull(config.complianceUrl),
		accessModes: requireList(config.accessModes, readAccessMode),
		requestedKeys: requireList(config.requestedKeys, requireText),
		extensions: isRecord(config.extensions) ? requireList(config.extensions, readExtension) : null,
		webhooks: isRecord(config.webhooks) ? readWebhooks(config.webhooks) : null,
	};
}

function readAccessMode(value: unknown): AccessMode {
	if (value !== 'store' && value !== 'personal') throw unexpectedAnswer();

	return value;
}

function readExtension(value: unknown): AppExtension {
	const { handle, target, title, path, size } = requireRecord(value);

	return {
		handle: requireText(handle),
		target: requireText(target),
		title: requireText(title),
		path: requireText(path),
		...(optionalText(size) && { size: requireText(size) }),
	};
}

function readWebhooks({ apiVersion, subscriptions }: Readonly<Record<string, unknown>>): AppWebhooks {
	return {
		apiVersion: requireText(apiVersion),
		subscriptions: requireList(subscriptions, (item) => {
			const { topic, url } = requireRecord(item);

			return { topic: requireText(topic), url: requireText(url) };
		}),
	};
}

function readComparison(value: unknown): AppConfigComparison {
	const comparison = requireRecord(value);

	return {
		fingerprint: requireText(comparison.fingerprint),
		fromVersion: numberOrNull(comparison.fromVersion),
		changes: requireList(comparison.changes, readChange),
		removals: requireNumber(comparison.removals),
		blocked: requireList(comparison.blocked, (item) => {
			const { code, field, message } = requireRecord(item);

			return {
				code: requireText(code),
				...(optionalText(field) && { field: requireText(field) }),
				message: requireText(message),
			};
		}),
		dashboardEdits: requireList(comparison.dashboardEdits, (item) => {
			const { version, fields, authorName, createdAt } = requireRecord(item);

			return {
				version: requireNumber(version),
				fields: requireList(fields, requireText),
				authorName: textOrNull(authorName),
				createdAt: requireDate(createdAt),
			};
		}),
		leftAlone: requireList(comparison.leftAlone, requireText),
	};
}

function readChange(value: unknown): AppConfigChange {
	const { field, kind, key, before, after, effect } = requireRecord(value);
	if (kind !== 'added' && kind !== 'changed' && kind !== 'removed') throw unexpectedAnswer();

	return {
		field: requireText(field),
		kind,
		...(optionalText(key) && { key: requireText(key) }),
		// Whatever was read from JSON is JSON.
		before: before as JsonValue,
		after: after as JsonValue,
		...(isRecord(effect) && { effect: { code: requireText(effect.code), stores: requireNumber(effect.stores) } }),
	};
}

function readApplied(value: unknown): AppliedConfig {
	const { version, comparison } = requireRecord(value);

	return { version: version === null ? null : readVersion(version), comparison: readComparison(comparison) };
}

function readVersion(value: unknown): AppVersion {
	const version = requireRecord(value);

	return {
		number: requireNumber(version.number),
		source: requireText(version.source),
		authorName: isRecord(version.author) ? requireText(version.author.name) : null,
		isSupport: requireBoolean(version.isSupport),
		message: textOrNull(version.message),
		commit: textOrNull(version.commit),
		restoredFrom: numberOrNull(version.restoredFrom),
		createdAt: requireDate(version.createdAt),
		isCurrent: requireBoolean(version.isCurrent),
		changedFields: requireList(version.changedFields, requireText),
	};
}
