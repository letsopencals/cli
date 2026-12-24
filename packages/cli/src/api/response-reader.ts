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

export function unexpectedAnswer(): CliError {
	return new CliError(
		'unexpected_answer',
		"The server sent an answer the CLI doesn't understand. Check the server address, or update the CLI with: npm install -g @opencals/cli@latest",
	);
}
