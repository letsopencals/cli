import { describe, expect, it } from 'vitest';
import { plainLine, plainText } from '../../src/core/plain-text';

describe('plainLine', () => {
	it.each([
		['colors and cursor movement', '\u001b[31mred\u001b[0m\u001b[2J\u001b[1;1H', 'red'],
		['a window title', '\u001b]0;title\u0007name', 'name'],
		['the one-byte form of an escape sequence', '\u009b31mred', 'red'],
		['bells, backspaces and deletes', 'a\u0007b\u0008c\u007f', 'abc'],
		['text-direction and invisible characters', 'a\u202eb\u200bc\ufeff', 'abc'],
		['line breaks of every kind', 'a\r\nb\u2028c\td', 'a b c d'],
	])('takes out %s', (_what, text, expected) => {
		expect(plainLine(text)).toBe(expected);
	});

	it('keeps ordinary text in any language', () => {
		const text = 'Café 東京 Студія 💈 “A & B”';

		expect(plainLine(text)).toBe(text);
	});
});

describe('plainText', () => {
	it('keeps line breaks and tabs, which JSON escapes', () => {
		expect(plainText('a\n\tb\u001b[31m\r\u202e')).toBe('a\n\tb');
	});
});
