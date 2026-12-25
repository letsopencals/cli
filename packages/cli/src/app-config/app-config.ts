import type { JsonValue } from '../core/json';

export type AccessMode = 'store' | 'personal';

export type AppExtension = {
	handle: string;
	target: string;
	title: string;
	path: string;
	size?: string;
};

export type AppWebhooks = {
	apiVersion: string;
	subscriptions: { topic: string; url: string }[];
};

/** An app's configuration as Opencals takes and answers it: complete, and with full addresses. */
export type AppConfig = {
	name: string;
	description: string | null;
	appUrl: string | null;
	embedded: boolean;
	redirectUrls: string[];
	complianceUrl: string | null;
	accessModes: AccessMode[];
	requestedKeys: string[];
	extensions: AppExtension[] | null;
	webhooks: AppWebhooks | null;
};

export type AppConfigField = keyof AppConfig;

/** One difference between two configurations. `key` names the list item it is about. */
export type AppConfigChange = {
	/** An `AppConfigField`, or a field added to Opencals after this CLI. */
	field: string;
	kind: 'added' | 'changed' | 'removed';
	key?: string;
	before?: JsonValue;
	after?: JsonValue;
	/** What it means for the stores that have the app. */
	effect?: { code: string; stores: number };
};

const FILE_KEYS: Readonly<Record<AppConfigField, string>> = {
	name: 'name',
	description: 'description',
	appUrl: 'url',
	embedded: 'embedded',
	redirectUrls: 'redirect_urls',
	complianceUrl: 'compliance_url',
	accessModes: 'access.modes',
	requestedKeys: 'access.permissions',
	extensions: 'extensions',
	webhooks: 'webhooks',
};

/** The key a field has in the file. Anything else, such as a field this CLI doesn't know, stays as it is. */
export function fileKeyOf(field: string): string {
	return Object.hasOwn(FILE_KEYS, field) ? FILE_KEYS[field as AppConfigField] : field;
}
