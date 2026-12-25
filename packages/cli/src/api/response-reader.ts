import { CliError } from '../core/cli-error';

export type UnknownRecord = Readonly<Record<string, unknown>>;

export function isRecord(value: unknown): value is UnknownRecord {
	return typeof value === 'object' && value !== null;
}

export function optionalText(value: unknown): string | undefined {
	return typeof value === 'string' && value !== '' ? value : undefined;
}

/** For the parts of an answer the CLI can't do without. Fields it doesn't know are ignored. */
export function requireRecord(value: unknown): UnknownRecord {
	if (!isRecord(value)) throw unexpectedAnswer();

	return value;
}

export function requireText(value: unknown): string {
	if (typeof value !== 'string') throw unexpectedAnswer();

	return value;
}

export function textOrNull(value: unknown): string | null {
	return value === null || value === undefined ? null : requireText(value);
}

export function requireNumber(value: unknown): number {
	if (typeof value !== 'number') throw unexpectedAnswer();

	return value;
}

export function numberOrNull(value: unknown): number | null {
	return value === null || value === undefined ? null : requireNumber(value);
}

export function requireBoolean(value: unknown): boolean {
	if (typeof value !== 'boolean') throw unexpectedAnswer();

	return value;
}

export function requireList<Item>(value: unknown, readItem: (item: unknown) => Item): Item[] {
	if (!Array.isArray(value)) throw unexpectedAnswer();

	return value.map((item) => readItem(item));
}

export function requireDate(value: unknown): string {
	const text = requireText(value);
	if (Number.isNaN(Date.parse(text))) throw unexpectedAnswer();

	return text;
}

export function unexpectedAnswer(): CliError {
	return new CliError(
		'unexpected_answer',
		"The server sent an answer the CLI doesn't understand. Check the server address, or update the CLI with: npm install -g @opencals/cli@latest",
	);
}
