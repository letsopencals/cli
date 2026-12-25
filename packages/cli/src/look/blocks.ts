import { cutLine, GLUE, lineWidth, spansOf, wrapLine, type Color, type Line, type Span } from './line';
import { SIGNS } from './signs';

/** What a command shows. It is plain data, so that all text in it can be cleaned before it is laid out. */
export type Block = Line | Rows | Box | Signed;

/** Cells below each other. */
export interface Rows {
	rows: readonly (readonly Line[])[];
	/** How far they are moved in. */
	indent?: number;
}

/** For the one thing to read at the end. */
export interface Box {
	title: string;
	tone: Color;
	content: readonly Block[];
}

/** Sentences that say how something went. */
export interface Signed {
	sign: 'done' | 'warning' | 'failed';
	lines: readonly Line[];
}

const SIGN_COLORS = { done: 'green', warning: 'yellow', failed: 'red' } as const;
/** Lines longer than this are hard to read, however wide the terminal is. */
const WIDEST = 100;
const COLUMN_GAP = 2;
/** A longer cell, such as two addresses, pushes only the rest of its own row to the right. */
const WIDEST_COLUMN = 40;
/** A cell that has to be broken needs at least this much room, or it goes on a line of its own. */
const NARROWEST_CELL = 24;
const NARROW_INDENT = 4;
/** The border and two spaces, on both sides. */
const BOX_EDGES = 6;

export function layOut(blocks: readonly Block[], terminalWidth: number): Span[][] {
	const width = Math.min(terminalWidth, WIDEST);

	return blocks.flatMap((block) => layOutBlock(block, width)).map(withoutGlue);
}

function layOutBlock(block: Block, width: number): Span[][] {
	if (isBox(block)) return boxLines(block, width);
	if (isRows(block)) return rowLines(block, width);
	if (isSigned(block)) return signedLines(block, width);

	const spans = spansOf(block);
	const [first] = spans;

	return wrapLine(spans, width, first ? (/^ */.exec(first.text)?.[0].length ?? 0) : 0);
}

function isBox(block: Block): block is Box {
	return typeof block === 'object' && 'content' in block;
}

function isRows(block: Block): block is Rows {
	return typeof block === 'object' && 'rows' in block;
}

function isSigned(block: Block): block is Signed {
	return typeof block === 'object' && 'sign' in block;
}

function signedLines({ sign, lines }: Signed, width: number): Span[][] {
	const [first = [], ...rest] = lines.flatMap((line) => wrapLine(spansOf(line), width - 2));

	return [[{ text: `${SIGNS[sign]} `, color: SIGN_COLORS[sign] }, ...first], ...rest.map((line) => [{ text: '  ' }, ...line])];
}

/** Without its right side when something in it is wider than the terminal. That is never cut or broken. */
function boxLines({ title, tone, content }: Box, width: number): Span[][] {
	const { corners, line: dash, side } = SIGNS;
	const inside = content.flatMap((block) => layOutBlock(block, width - BOX_EDGES));
	const shownTitle = cutLine([{ text: title, isBold: true, color: tone }], Math.max(width - BOX_EDGES - 1, 1));
	const widest = Math.max(lineWidth(shownTitle) + 1, ...inside.map(lineWidth));
	const isOpen = widest > width - BOX_EDGES;
	const room = isOpen ? Math.max(width - BOX_EDGES, 1) : widest;

	const edge = (text: string): Span => ({ text, color: tone });
	const line = (length: number) => dash.repeat(Math.max(length, 0));
	const row = (spans: Span[]): Span[] =>
		isOpen
			? [edge(side), { text: '  ' }, ...spans]
			: [edge(side), { text: '  ' }, ...spans, { text: ' '.repeat(room - lineWidth(spans) + 2) }, edge(side)];

	return [
		[
			edge(`${corners.top[0]}${dash} `),
			...shownTitle,
			edge(` ${line(room + 1 - lineWidth(shownTitle))}${isOpen ? '' : corners.top[1]}`),
		],
		row([]),
		...inside.map(row),
		row([]),
		[edge(`${corners.bottom[0]}${line(room + 4)}${isOpen ? '' : corners.bottom[1]}`)],
	];
}

function rowLines({ rows, indent = 0 }: Rows, width: number): Span[][] {
	const cells = rows.map((row) => row.map(spansOf));
	const count = Math.max(0, ...cells.map((row) => row.length));
	const starts = [indent];
	for (let index = 0; index < count; index++) {
		const widths = cells.map((row) => lineWidth(row[index] ?? [])).filter((cell) => cell <= WIDEST_COLUMN);
		const columnWidth = Math.max(0, ...widths);
		starts.push((starts[index] ?? 0) + (columnWidth > 0 ? columnWidth + COLUMN_GAP : 0));
	}

	const lines = cells.map((row) => rowOf(row, starts, width));
	const isNarrow = width - (starts[1] ?? 0) < NARROWEST_CELL && lines.some(({ length }) => length > 1);

	// All rows in the same way, or it isn't seen anymore what belongs together.
	return isNarrow ? cells.flatMap((row) => rowOf(row, starts, width, true)) : lines.flat();
}

/** `isBroken` puts everything after the first cell below it, which also happens once one had to be broken. */
function rowOf(cells: readonly Span[][], starts: readonly number[], width: number, isBroken = false): Span[][] {
	const lines: Span[][] = [];
	let line: Span[] = [];
	const [first = 0, second = 0] = starts;
	const below = width - second >= NARROWEST_CELL ? second : first + NARROW_INDENT;
	const goTo = (column: number) => {
		line = [...line, { text: ' '.repeat(Math.max(column - lineWidth(line), 0)) }];
	};

	for (const [index, cell] of cells.entries()) {
		if (lineWidth(cell) === 0) continue;
		const isFirst = line.length === 0 && lines.length === 0;
		const start = isFirst ? (starts[index] ?? 0) : Math.max(starts[index] ?? 0, lineWidth(line) + COLUMN_GAP);
		const room = width - start;
		const longestWord = Math.max(...wrapLine(cell, 1).map(lineWidth));

		if ((isFirst || !isBroken) && lineWidth(cell) <= room) {
			goTo(start);
			line = [...line, ...cell];
		} else if (isFirst || (!isBroken && room >= NARROWEST_CELL && longestWord <= room)) {
			goTo(start);
			const [begin = [], ...rest] = wrapLine(cell, room);
			lines.push([...line, ...begin]);
			for (const next of rest) lines.push([{ text: ' '.repeat(start) }, ...next]);
			line = lines.pop() ?? [];
			isBroken ||= !isFirst;
		} else {
			lines.push(line);
			line = [];
			for (const next of wrapLine(cell, width - below)) lines.push([{ text: ' '.repeat(below) }, ...next]);
			line = lines.pop() ?? [];
			isBroken = true;
		}
	}

	return [...lines, line];
}

function withoutGlue(spans: Span[]): Span[] {
	return spans.map((span) => ({ ...span, text: span.text.replaceAll(GLUE, ' ') }));
}
