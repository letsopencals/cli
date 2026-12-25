import type { JsonValue } from '../core/json';
import type { AppConfig, AppConfigChange } from './app-config';

/**
 * The differences between two configurations, item by item, in the form Opencals answers them: one for a text or a
 * switch, one for each item of a list.
 */
export function compareConfigs(before: AppConfig, after: AppConfig): AppConfigChange[] {
	return [
		...valueChanges('name', before.name, after.name),
		...valueChanges('description', before.description, after.description),
		...valueChanges('appUrl', before.appUrl, after.appUrl),
		...valueChanges('embedded', before.embedded, after.embedded),
		...listChanges('redirectUrls', byValue(before.redirectUrls), byValue(after.redirectUrls)),
		...valueChanges('complianceUrl', before.complianceUrl, after.complianceUrl),
		...listChanges('accessModes', byValue(before.accessModes), byValue(after.accessModes)),
		...listChanges('requestedKeys', byValue(before.requestedKeys), byValue(after.requestedKeys)),
		...listChanges('extensions', byHandle(before), byHandle(after)),
	];
}

function byValue(items: readonly string[]): Map<string, JsonValue> {
	return new Map(items.map((item) => [item, item]));
}

function byHandle({ extensions }: AppConfig): Map<string, JsonValue> {
	return new Map((extensions ?? []).map((extension) => [extension.handle, { ...extension }]));
}

function valueChanges(field: string, before: JsonValue, after: JsonValue): AppConfigChange[] {
	if (before === after) return [];
	if (after === null || after === false) return [{ field, kind: 'removed', before, after }];

	return [{ field, kind: before === null ? 'added' : 'changed', before, after }];
}

function listChanges(
	field: string,
	before: ReadonlyMap<string, JsonValue>,
	after: ReadonlyMap<string, JsonValue>,
): AppConfigChange[] {
	const removed = [...before].filter(([key]) => !after.has(key));
	const added = [...after].filter(([key]) => !before.has(key));
	const changed = [...after].filter(([key, item]) => before.has(key) && !isSame(before.get(key), item));
	const changes: AppConfigChange[] = [
		...removed.map(([key, item]) => ({ field, kind: 'removed' as const, key, before: item })),
		...added.map(([key, item]) => ({ field, kind: 'added' as const, key, after: item })),
		...changed.map(([key, item]) => ({ field, kind: 'changed' as const, key, before: before.get(key), after: item })),
	];
	if (changes.length > 0 || isSame([...before.keys()], [...after.keys()])) return changes;

	return [{ field, kind: 'changed', before: [...before.keys()], after: [...after.keys()] }];
}

function isSame(one: unknown, other: unknown): boolean {
	return JSON.stringify(one) === JSON.stringify(other);
}
