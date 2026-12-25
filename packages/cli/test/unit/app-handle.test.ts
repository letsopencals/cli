import { describe, expect, it } from 'vitest';
import { deriveHandle, handleProblem } from '../../src/template/app-handle';

describe('a handle', () => {
	it.each([
		['Meeting Notes', 'meeting-notes'],
		['  Café & Notes! ', 'cafe-notes'],
		[`${'long '.repeat(8)}name`, 'long-long-long-long-long-long-long-long'],
		['予約', ''],
	])('made from "%s" is "%s"', (name, handle) => {
		expect(deriveHandle(name)).toBe(handle);
	});

	it.each(['', 'ab', 'a--b', '-ab', 'Abc', 'a_b', 'x'.repeat(41), 'opengraph-image', "a';b"])('can’t be "%s"', (handle) => {
		expect(handleProblem(handle)).toBeDefined();
	});

	it('can be anything else', () => {
		expect([handleProblem('abc'), handleProblem('my-app-2')]).toEqual([undefined, undefined]);
	});
});
