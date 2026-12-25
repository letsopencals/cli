import type { AppExtension } from './app-config';
import type { TableReader } from './table-reader';

export const EXTENSION_KEYS = ['handle', 'target', 'title', 'path', 'size'];
export const EXTENSION_TARGETS = [
	'appointment.details.block',
	'order.details.block',
	'customer.details.block',
	'appointment.details.action',
	'order.details.action',
	'customer.details.action',
];

const SIZES = ['default', 'large'];
const MOST_EXTENSIONS = 20;
const MOST_BLOCKS_PER_TARGET = 1;
const MOST_ACTIONS_PER_TARGET = 5;
const LONGEST_TITLE = 40;
const LONGEST_PATH = 512;
const HANDLE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const PATH = /^\/[A-Za-z0-9\-._~/%]*$/;
const ENCODED_DOT_OR_SLASH = /%(2e|2f|5c)/i;
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/;

export function isActionTarget(target: string): boolean {
	return target.endsWith('.action');
}

/** Reads every `[[extensions]]`. Undefined when one of them has a problem. */
export function readExtensions(file: TableReader): AppExtension[] | undefined {
	const tables = file.tables('extensions', EXTENSION_KEYS);
	const handles = new Set<string>();
	const perTarget = new Map<string, number>();
	const extensions = tables.map((table) => table && readExtension(table, handles, perTarget));

	if (tables.length > MOST_EXTENSIONS) return file.report('extensions', `can have at most ${MOST_EXTENSIONS}`);

	return extensions.every((extension) => extension !== undefined) ? extensions : undefined;
}

function readExtension(
	table: TableReader,
	handles: Set<string>,
	perTarget: Map<string, number>,
): AppExtension | undefined {
	const handle = readHandle(table, handles);
	const target = readTarget(table, perTarget);
	const title = table.requiredText('title', { longest: LONGEST_TITLE });
	const path = table.requiredText('path', { longest: LONGEST_PATH });
	const size = readSize(table, target);

	if (title && CONTROL_CHARACTER.test(title)) return table.report('title', "can't have line breaks or tabs in it");
	// Opencals counts an emoji of a title as two.
	if (title && title.length > LONGEST_TITLE) {
		return table.report('title', `can have at most ${LONGEST_TITLE} characters, and an emoji counts as two or more`);
	}
	if (path && !isExtensionPath(path)) {
		return table.report('path', 'must be a path in your app, like /extensions/booking-note, without ? or #');
	}
	if (!handle || !target || !title || !path || size === undefined) return undefined;

	return { handle, target, title, path, ...(size && { size }) };
}

function readHandle(table: TableReader, handles: Set<string>): string | undefined {
	const handle = table.requiredText('handle', {
		longest: 40,
		pattern: [HANDLE, 'can only have a-z, 0-9 and hyphens between them'],
	});
	if (handle && handles.has(handle)) return table.report('handle', 'is used by another extension of this file');
	if (handle) handles.add(handle);

	return handle;
}

function readTarget(table: TableReader, perTarget: Map<string, number>): string | undefined {
	const target = table.requiredText('target', { longest: 100 });
	if (!target) return undefined;
	if (!EXTENSION_TARGETS.includes(target)) {
		return table.report('target', `must be one of ${EXTENSION_TARGETS.join(', ')}`);
	}

	const count = (perTarget.get(target) ?? 0) + 1;
	perTarget.set(target, count);
	const most = isActionTarget(target) ? MOST_ACTIONS_PER_TARGET : MOST_BLOCKS_PER_TARGET;

	return count > most ? table.report('target', `can be used at most ${most === 1 ? 'once' : `${most} times`}`) : target;
}

/** Null when the file doesn't say. */
function readSize(table: TableReader, target: string | undefined): string | null | undefined {
	if (!table.has('size')) return null;
	if (target && !isActionTarget(target)) return table.report('size', 'is only for actions, not for blocks');
	const size = table.requiredText('size', { longest: 100 });

	return size === undefined || SIZES.includes(size) ? size : table.report('size', `must be ${SIZES.join(' or ')}`);
}

/** The dashboard builds the frame's address from it, so it can't step out of the app's own address. */
function isExtensionPath(path: string): boolean {
	if (!PATH.test(path) || path.startsWith('//') || ENCODED_DOT_OR_SLASH.test(path)) return false;
	const segments = path.slice(1).split('/');

	return segments.every((segment, index) => {
		if (segment === '') return index === segments.length - 1;

		return segment !== '.' && segment !== '..' && isDecodable(segment);
	});
}

function isDecodable(text: string): boolean {
	try {
		decodeURIComponent(text);

		return true;
	} catch {
		return false;
	}
}
