import type { ConfigProblem } from './config-problems';

type Table = Readonly<Record<string, unknown>>;

interface TextRules {
	longest: number;
	/** A pattern the text must match, and what to say when it doesn't. */
	pattern?: readonly [RegExp, string];
	/** Spaces around the text are part of it. */
	keepsSpaces?: boolean;
}

const LONGEST_KEY_SHOWN = 60;

/**
 * Reads the values of one TOML table and collects what is wrong with them, unknown keys included. A value that can't be
 * read is undefined, and its problem is in the list.
 */
export class TableReader {
	constructor(
		private readonly table: Table,
		/** What the table's keys start with, such as `access.`. */
		private readonly prefix: string,
		private readonly knownKeys: readonly string[],
		private readonly problems: ConfigProblem[],
	) {
		for (const key of Object.keys(table)) {
			if (!knownKeys.includes(key)) this.report(shorten(key), `isn't a key of this file.${this.suggestionFor(key)}`);
		}
	}

	has(key: string): boolean {
		return Object.hasOwn(this.table, key);
	}

	report(key: string, message: string): undefined {
		this.problems.push({ key: this.prefix + key, message });
	}

	requiredText(key: string, rules: TextRules): string | undefined {
		return this.has(key) ? this.text(key, rules) : this.report(key, 'is missing');
	}

	/** Null when the file doesn't have the key. */
	optionalText(key: string, rules: TextRules): string | null | undefined {
		return this.has(key) ? this.text(key, rules) : null;
	}

	requiredBoolean(key: string): boolean | undefined {
		if (!this.has(key)) return this.report(key, 'is missing');
		const value = this.table[key];

		return typeof value === 'boolean' ? value : this.report(key, 'must be true or false');
	}

	requiredNumber(key: string, lowest: number, highest: number): number | undefined {
		return this.has(key) ? this.number(key, lowest, highest) : this.report(key, 'is missing');
	}

	optionalNumber(key: string, lowest: number, highest: number): number | null | undefined {
		return this.has(key) ? this.number(key, lowest, highest) : null;
	}

	/** `most` different ones: a repeated text counts once. */
	requiredTexts(key: string, most: number): string[] | undefined {
		if (!this.has(key)) return this.report(key, 'is missing');
		const list = this.table[key];
		if (!Array.isArray(list)) return this.report(key, 'must be a list, like ["one", "two"]');

		const texts = list.map((value: unknown, index) =>
			typeof value === 'string' && value.trim() ? value.trim() : this.report(`${key}[${index}]`, 'must be a text'),
		);
		if (new Set(texts).size > most) return this.report(key, `can have at most ${most}`);

		return texts.every((text) => text !== undefined) ? texts : undefined;
	}

	requiredTable(key: string, knownKeys: readonly string[]): TableReader | undefined {
		return this.has(key) ? this.tableAt(key, this.table[key], knownKeys) : this.report(key, 'is missing');
	}

	optionalTable(key: string, knownKeys: readonly string[]): TableReader | null | undefined {
		return this.has(key) ? this.tableAt(key, this.table[key], knownKeys) : null;
	}

	/** One reader for each `[[key]]`. Entries that aren't tables are reported and left out. */
	tables(key: string, knownKeys: readonly string[]): (TableReader | undefined)[] {
		if (!this.has(key)) return [];
		const list = this.table[key];
		if (!Array.isArray(list)) {
			this.report(key, `must be written as [[${key}]]`);

			return [];
		}

		return list.map((value: unknown, index) => this.tableAt(`${key}[${index}]`, value, knownKeys));
	}

	private tableAt(key: string, value: unknown, knownKeys: readonly string[]): TableReader | undefined {
		if (!isTable(value)) return this.report(key, 'must be a table');

		return new TableReader(value, `${this.prefix}${key}.`, knownKeys, this.problems);
	}

	private text(key: string, { longest, pattern, keepsSpaces }: TextRules): string | undefined {
		const value = this.table[key];
		if (typeof value !== 'string') return this.report(key, 'must be a text');

		const text = keepsSpaces ? value : value.trim();
		if (!text) return this.report(key, "can't be empty");
		// Counted as people see them, so an emoji is one.
		if ([...text].length > longest) return this.report(key, `can have at most ${longest} characters`);
		if (pattern && !pattern[0].test(text)) return this.report(key, pattern[1]);

		return text;
	}

	private number(key: string, lowest: number, highest: number): number | undefined {
		const value = this.table[key];
		const isValid = typeof value === 'number' && Number.isInteger(value) && value >= lowest && value <= highest;

		return isValid ? value : this.report(key, `must be a whole number from ${lowest} to ${highest}`);
	}

	private suggestionFor(key: string): string {
		if (key.length > LONGEST_KEY_SHOWN) return '';
		const plain = (text: string) => text.toLowerCase().replace(/[^a-z]/g, '');
		const [nearest] = this.knownKeys
			.map((known) => ({ known, distance: editDistance(plain(key), plain(known)) }))
			.filter(({ known, distance }) => distance <= Math.min(2, known.length / 3))
			.sort((one, other) => one.distance - other.distance);

		return nearest ? ` Did you mean ${this.prefix}${nearest.known}?` : '';
	}
}

/** TOML dates are objects too. */
function isTable(value: unknown): value is Table {
	return typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);
}

function shorten(key: string): string {
	return key.length > LONGEST_KEY_SHOWN ? `${key.slice(0, LONGEST_KEY_SHOWN)}…` : key;
}

/** How many letters have to be added, left out or replaced to get from one word to the other. */
function editDistance(from: string, to: string): number {
	let row = Array.from({ length: to.length + 1 }, (_, index) => index);

	for (const [fromIndex, letter] of [...from].entries()) {
		const next = [fromIndex + 1];
		for (const [toIndex, other] of [...to].entries()) {
			const replaced = (row[toIndex] ?? 0) + (letter === other ? 0 : 1);
			next.push(Math.min(replaced, (row[toIndex + 1] ?? 0) + 1, (next[toIndex] ?? 0) + 1));
		}
		row = next;
	}

	return row[to.length] ?? 0;
}
