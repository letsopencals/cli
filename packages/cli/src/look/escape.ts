import type { Color, Span } from './line';
import type { Look } from './look';
import { withOldSigns } from './signs';

/** The terminal's own colors, so they follow the person's theme. */
const COLORS: Readonly<Record<Color, number>> = { red: 31, green: 32, yellow: 33, cyan: 36 };

export const HIDE_CURSOR = '\u001b[?25l';
export const SHOW_CURSOR = '\u001b[?25h';
const RESET = '\u001b[0m';
const COLOR_SEQUENCE = /(\u001b\[[\d;:]*m)/;

export function render(spans: readonly Span[], { hasColor, hasOldSigns }: Look): string {
	const text = spans.map((span) => (hasColor ? renderSpan(span) : span.text)).join('');

	return hasOldSigns ? withOldSigns(text) : text;
}

/** Goes to the start of what was drawn, and takes it away with everything below. */
export function eraseRows(rows: number): string {
	return `\r${rows > 1 ? `\u001b[${rows - 1}A` : ''}\u001b[J`;
}

/**
 * The line of a program with its own colors. `clean` gets every piece between them, so nothing else that controls the
 * terminal is left.
 */
export function withOwnColors(line: string, clean: (text: string) => string): string {
	const parts = line.split(COLOR_SEQUENCE).map((part, index) => (index % 2 === 1 ? part : clean(part)));

	return parts.join('') + RESET;
}

function renderSpan({ text, color, isBold, isDim }: Span): string {
	const colored = color ? `\u001b[${COLORS[color]}m${text}\u001b[39m` : text;

	return isBold || isDim ? `\u001b[${isBold ? 1 : 2}m${colored}\u001b[22m` : colored;
}
