import { textWidth } from './text-width';

export type Color = 'red' | 'green' | 'yellow' | 'cyan';

export interface Style {
	color?: Color;
	isBold?: boolean;
	isDim?: boolean;
}

export interface Span extends Style {
	text: string;
}

/** One line for people. A style only repeats what the text says: it is left out where it can't be shown. */
export type Line = string | Span | readonly (string | Span)[];

/** Between two words that stay on one line. */
export const GLUE = '\u00a0';

/** What a person can type or open, wherever a sentence names it. */
const COMMAND_OR_ADDRESS =
	/(opencals (?:login|logout|whoami|app [a-z]+)(?: \d+| --config [a-z0-9-]+)*|https?:\/\/[^\s,;)]*[^\s,;).:])/;

export const dim = (text: string): Span => ({ text, isDim: true });
export const bold = (text: string): Span => ({ text, isBold: true });
export const colored = (color: Color, text: string): Span => ({ text, color });

export function spansOf(line: Line): Span[] {
	const parts = Array.isArray(line) ? (line as readonly (string | Span)[]) : [line as string | Span];

	return parts.flatMap((part) => (typeof part === 'string' ? highlight(part) : [part]));
}

export function lineWidth(spans: readonly Span[]): number {
	return spans.reduce((width, { text }) => width + textWidth(text), 0);
}

/**
 * Breaks a line between words. A word that is wider than a whole line, such as an address, stays in one piece and is
 * left for the terminal to break, so that it can still be opened and copied.
 */
export function wrapLine(spans: readonly Span[], width: number, indent = 0): Span[][] {
	const lines: Span[][] = [];
	let line: Span[] = [];

	for (const { space, word } of wordsOf(spans)) {
		if (line.length > 0 && lineWidth([...line, ...space, ...word]) > width) {
			lines.push(line);
			line = indent > 0 ? [{ text: ' '.repeat(indent) }, ...word] : word;
		} else {
			line = [...line, ...space, ...word];
		}
	}

	return [...lines, line];
}

/** The start of a line that has to fit, with … where it was cut. */
export function cutLine(spans: readonly Span[], width: number): Span[] {
	if (lineWidth(spans) <= width) return [...spans];

	const kept: Span[] = [];
	let left = width - 1;
	for (const span of spans) {
		let text = '';
		for (const character of span.text) {
			if (textWidth(text + character) > left) return [...kept, { ...span, text: `${text}…` }];
			text += character;
		}
		kept.push(span);
		left -= textWidth(text);
	}

	return kept;
}

function highlight(text: string): Span[] {
	return text
		.split(COMMAND_OR_ADDRESS)
		.map((part, index) => (index % 2 === 1 ? colored('cyan', part) : { text: part }))
		.filter((span) => span.text);
}

interface Word {
	space: Span[];
	/** More than one where the style changes within it. */
	word: Span[];
}

function wordsOf(spans: readonly Span[]): Word[] {
	const words: Word[] = [];

	for (const span of spans) {
		for (const text of span.text.split(/( +)/).filter(Boolean)) {
			const last = words.at(-1);
			if (text.startsWith(' ')) {
				if (last && last.word.length === 0) last.space.push({ ...span, text });
				else words.push({ space: [{ ...span, text }], word: [] });
			} else if (last) {
				last.word.push({ ...span, text });
			} else {
				words.push({ space: [], word: [{ ...span, text }] });
			}
		}
	}

	return words;
}
