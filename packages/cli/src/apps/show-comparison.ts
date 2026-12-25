import type { DeveloperApp, AppConfigComparison } from '../api/developer-apps';
import { fileKeyOf, type AppConfigChange } from '../app-config/app-config';
import { columns } from '../core/columns';
import type { JsonValue } from '../core/json';
import type { Line } from '../core/output';

/** The changes, and whatever else a comparison has to say. Two files are compared without the rest. */
type ShownComparison = Pick<AppConfigComparison, 'changes'> & Partial<AppConfigComparison>;

const SIGNS = { added: '+', changed: '~', removed: '-' } as const;
const COLORS = { added: 'green', changed: 'yellow', removed: 'red' } as const;
/** How a change names an item of these lists. Other fields go by their key in the file. */
const ITEM_NAMES: Readonly<Record<string, string>> = {
	redirectUrls: 'redirect url',
	accessModes: 'access mode',
	requestedKeys: 'permission',
	extensions: 'extension',
	webhooks: 'webhook',
};
const LONGEST_VALUE = 80;

/** `Meeting Notes (14 stores): changes to version 12`. */
export function comparisonHeading(
	{ name, installCount }: Pick<DeveloperApp, 'name' | 'installCount'>,
	{ fromVersion }: Pick<AppConfigComparison, 'fromVersion'>,
): string {
	const target = fromVersion === null ? 'the live settings' : `version ${fromVersion}`;

	return `${name} (${stores(installCount)}): changes to ${target}`;
}

/** A comparison for people. It reads the same without colors. */
export function comparisonLines(heading: string, comparison: ShownComparison): Line[] {
	const { changes, dashboardEdits = [], leftAlone = [], blocked = [] } = comparison;
	const editRows = dashboardEdits.map(({ version, createdAt, authorName, fields }) => [
		`version ${version}`,
		createdAt.slice(0, 10),
		authorName ?? 'someone who has left',
		fields.map(fileKeyOf).join(', '),
	]);

	return [
		heading,
		...section('', changeLines(changes)),
		...section('Changed outside this file since its last deploy or pull. This would undo it:', columns(editRows)),
		...section('Left as it is:', leftAlone.map((name) => `  ${fileKeyOf(name)}`)),
		...section(
			"Opencals doesn't let this through:",
			blockedReasons(blocked).map((reason) => ({ text: `  ${reason}`, color: 'red' as const })),
		),
	];
}

/** The rules that stop a configuration, each with the file's key it is about. */
export function blockedReasons(blocked: AppConfigComparison['blocked']): string[] {
	return blocked.map(({ field, message }) => (field ? `${fileKeyOf(field)}: ${message}` : message));
}

function section(title: string, lines: readonly Line[]): Line[] {
	return lines.length > 0 ? ['', ...(title ? [title] : []), ...lines] : [];
}

function changeLines(changes: readonly AppConfigChange[]): Line[] {
	const rows = changes.map((change) => [describeItem(change), describeSubject(change), describeEffect(change)]);

	return columns(rows).map((line, index) => {
		const { kind } = changes[index] as AppConfigChange;

		return { text: `  ${SIGNS[kind]}${line.slice(1)}`, color: COLORS[kind] };
	});
}

function describeItem({ field }: AppConfigChange): string {
	return Object.hasOwn(ITEM_NAMES, field) ? String(ITEM_NAMES[field]) : fileKeyOf(field);
}

function describeSubject({ field, kind, key, before, after }: AppConfigChange): string {
	if (key !== undefined && kind !== 'changed') return key;
	if (key !== undefined) return `${key}: ${describeParts(before, after)}`;
	if (Array.isArray(before)) return 'in another order';
	if (field === 'embedded') return `${before} → ${after}`;
	if (kind === 'added') return shorten(after);

	return kind === 'removed' ? shorten(before) : `${shorten(before)} → ${shorten(after)}`;
}

/** The parts of a list item, such as an extension's title, that aren't the same. */
function describeParts(before: JsonValue | undefined, after: JsonValue | undefined): string {
	const [from, to] = [partsOf(before), partsOf(after)];
	const names = [...new Set([...from.keys(), ...to.keys()])].filter((name) => from.get(name) !== to.get(name));

	return names.map((name) => `${name} ${from.get(name) ?? 'none'} → ${to.get(name) ?? 'none'}`).join(', ');
}

function partsOf(item: JsonValue | undefined): Map<string, string> {
	const parts = typeof item === 'object' && item !== null ? Object.entries(item) : [];

	return new Map(parts.map(([name, value]) => [name, shorten(value)]));
}

function describeEffect({ field, kind, effect }: AppConfigChange): string {
	if (field === 'extensions' && kind === 'removed') return 'disappears from the dashboard now';
	if (field === 'embedded' && kind === 'removed') return 'no longer opens inside the dashboard';
	if (!effect || effect.stores === 0) return '';

	switch (effect.code) {
		case 'needs_approval':
			return `${stores(effect.stores)} must approve it before the app gets it`;
		case 'removed_from_stores':
			return `removed from ${stores(effect.stores)} now`;
		case 'access_kept':
			return `${stores(effect.stores)} with it ${effect.stores === 1 ? 'keeps' : 'keep'} it, new installs don't get it`;
		default:
			return '';
	}
}

/** Addresses are shown whole: their end is often what changed. */
function shorten(value: JsonValue | undefined): string {
	const text = typeof value === 'string' ? value : JSON.stringify(value ?? null);
	const isShort = text.length <= LONGEST_VALUE || URL.canParse(text);

	return isShort ? text : `${text.slice(0, LONGEST_VALUE)}…`;
}

function stores(count: number): string {
	return count === 1 ? '1 store' : `${count} stores`;
}
