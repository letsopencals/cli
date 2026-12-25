import type { DeveloperApp, AppConfigComparison } from '../api/developer-apps';
import { fileKeyOf, type AppConfigChange } from '../app-config/app-config';
import { columns } from '../core/columns';
import type { JsonValue } from '../core/json';
import type { Block } from '../look/blocks';
import { bold, colored, dim, GLUE, type Line, type Span } from '../look/line';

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
const EDITS_TITLE = 'Changed outside this file since its last deploy or pull. This would undo it:';
const LEFT_ALONE_TITLE = 'Left as it is:';
const BLOCKED_TITLE = "Opencals doesn't let this through:";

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
		...section(EDITS_TITLE, columns(editRows)),
		...section(LEFT_ALONE_TITLE, leftAlone.map((name) => `  ${fileKeyOf(name)}`)),
		...section(
			BLOCKED_TITLE,
			blockedReasons(blocked).map((reason) => ({ text: `  ${reason}`, color: 'red' as const })),
		),
	];
}

/** The same for a terminal, where the values that go away are dim. */
export function comparisonView(heading: string, comparison: ShownComparison): Block[] {
	const { changes, dashboardEdits = [], leftAlone = [], blocked = [] } = comparison;
	const editRows = dashboardEdits.map(({ version, createdAt, authorName, fields }) => [
		`version ${version}`,
		dim(createdAt.slice(0, 10)),
		authorName ?? 'someone who has left',
		fields.map(fileKeyOf).join(', '),
	]);

	return [
		'',
		bold(heading),
		'',
		...changesView(changes),
		...(editRows.length > 0
			? ['', { sign: 'warning' as const, lines: [EDITS_TITLE] }, { rows: editRows, indent: 2 }]
			: []),
		...leftAloneView(leftAlone),
		...(blocked.length > 0
			? ['', { sign: 'failed' as const, lines: [BLOCKED_TITLE, ...blockedReasons(blocked)] }]
			: []),
		'',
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

/** The changes alone, with how many there are when there is more than one. */
export function changesView(changes: readonly AppConfigChange[]): Block[] {
	return [
		{ rows: changes.map(changeCells), indent: 2 },
		...(changes.length > 1 ? ['', dim(`  ${countChanges(changes)}`)] : []),
	];
}

/** What Opencals didn't take over. */
export function leftAloneView(leftAlone: readonly string[]): Block[] {
	return leftAlone.length > 0 ? ['', LEFT_ALONE_TITLE, ...leftAlone.map((name) => dim(`  ${fileKeyOf(name)}`))] : [];
}

function changeCells(change: AppConfigChange): Line[] {
	const { kind } = change;
	const effect = describeEffect(change);

	return [
		colored(COLORS[kind], `${SIGNS[kind]} ${describeItem(change)}`),
		[...subjectSpans(change), ...(effect ? [dim(`  ${effect}`)] : [])],
	];
}

function subjectSpans(change: AppConfigChange): Span[] {
	const values = changedValues(change);

	return values
		? [dim(values[0]), dim(` →${GLUE}`), { text: values[1] }]
		: [{ text: describeSubject(change), isDim: change.kind === 'removed' }];
}

/** `1 added · 2 changed`. */
function countChanges(changes: readonly AppConfigChange[]): string {
	return (['added', 'changed', 'removed'] as const)
		.map((kind) => ({ kind, count: changes.filter((change) => change.kind === kind).length }))
		.filter(({ count }) => count > 0)
		.map(({ kind, count }) => `${count} ${kind}`)
		.join(' · ');
}

function describeItem({ field }: AppConfigChange): string {
	return Object.hasOwn(ITEM_NAMES, field) ? String(ITEM_NAMES[field]) : fileKeyOf(field);
}

function describeSubject(change: AppConfigChange): string {
	const { kind, key, before, after } = change;
	if (key !== undefined && kind !== 'changed') return key;
	if (key !== undefined) return `${key}: ${describeParts(before, after)}`;
	if (Array.isArray(before)) return 'in another order';

	return changedValues(change)?.join(' → ') ?? shorten(kind === 'added' ? after : before);
}

/** Before and after, for a field with one value. */
function changedValues({ field, kind, key, before, after }: AppConfigChange): [string, string] | undefined {
	if (key !== undefined || Array.isArray(before)) return undefined;

	return field === 'embedded' || kind === 'changed' ? [shorten(before), shorten(after)] : undefined;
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
