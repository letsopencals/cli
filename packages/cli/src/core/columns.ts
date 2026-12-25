import { plainLine } from './plain-text';

/** A longer cell, such as two addresses, pushes only the rest of its own row to the right. */
const WIDEST_COLUMN = 40;

/** Rows with their cells below each other, two spaces in. */
export function columns(rows: readonly (readonly string[])[]): string[] {
	const cells = rows.map((row) => row.map(plainLine));
	const widthOf = (index: number) =>
		Math.max(...cells.map((row) => row[index]?.length ?? 0).filter((width) => width <= WIDEST_COLUMN), 0);

	return cells.map((row) => `  ${row.map((cell, index) => cell.padEnd(widthOf(index))).join('  ')}`.trimEnd());
}
