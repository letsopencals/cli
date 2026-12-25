import { describe, expect, it } from 'vitest';
import type { AppConfigComparison } from '../../src/api/developer-apps';
import { confirmChanges } from '../../src/apps/confirm-changes';
import type { OptionValues } from '../../src/core/command';
import type { Terminal } from '../../src/core/terminal';

const APP = { name: 'Meeting Notes', handle: 'meeting-notes' };
const comparison = (removals: number, hasEdits = false): AppConfigComparison => ({
	fingerprint: 'f',
	fromVersion: 1,
	changes: [{ field: 'name', kind: 'changed' }],
	removals,
	blocked: [],
	dashboardEdits: hasEdits ? [{ version: 2, fields: ['name'], authorName: null, createdAt: '2026-12-01T00:00:00Z' }] : [],
	leftAlone: [],
});

/** Answers in turn, and remembers the questions. */
function terminalWith(...answers: string[]) {
	const asked: string[] = [];
	const ask = async (question: string) => {
		asked.push(question);

		return answers.shift() ?? '';
	};
	const terminal = { isInteractive: true, ask, confirm: async (question: string) => (await ask(question)) === 'y' };

	return { asked, terminal: terminal as unknown as Terminal };
}

const NO_TERMINAL = { isInteractive: false } as Terminal;

describe('confirmChanges', () => {
	it('asks y or n for additions and changes', async () => {
		expect(await confirmChanges(APP, comparison(0), {}, terminalWith('y').terminal)).toBe(true);
		expect(await confirmChanges(APP, comparison(0), {}, terminalWith('').terminal)).toBe(false);
	});

	it.each([
		['meeting-notes', true],
		[' meeting-notes ', true],
		['y', false],
		['Meeting Notes', false],
		['', false],
	])('takes the typed handle "%s" for a removal: %s', async (answer, isAgreed) => {
		const { asked, terminal } = terminalWith(answer);

		expect(await confirmChanges(APP, comparison(2), {}, terminal)).toBe(isAgreed);
		expect(asked).toEqual([expect.stringContaining('This removes 2 things')]);
	});

	it('asks about dashboard edits first, and stops at the first no', async () => {
		const { asked, terminal } = terminalWith('n');

		expect(await confirmChanges(APP, comparison(1, true), {}, terminal)).toBe(false);
		expect(asked).toHaveLength(1);
	});

	it.each<[number, boolean, OptionValues, string[]]>([
		[0, false, {}, ['--allow-updates']],
		[1, false, {}, ['--allow-deletes']],
		[1, false, { 'allow-updates': true }, ['--allow-deletes']],
		[0, true, { 'allow-updates': true }, ['--overwrite-dashboard-edits']],
		[0, true, { 'allow-deletes': true }, ['--overwrite-dashboard-edits']],
		[1, true, {}, ['--overwrite-dashboard-edits', '--allow-deletes']],
	])('names exactly the missing options (%i removals, edits: %s, %j)', async (removals, hasEdits, options, missing) => {
		const error = await confirmChanges(APP, comparison(removals, hasEdits), options, NO_TERMINAL).catch((e) => e);

		expect(error).toMatchObject({ code: 'confirmation_needed', exitCode: 3 });
		expect(error.message.match(/--[\w-]+/g)).toEqual(missing);
	});

	it('goes on without asking when the options answer, or nothing changes', async () => {
		const all = { 'allow-deletes': true, 'overwrite-dashboard-edits': true };

		expect(await confirmChanges(APP, comparison(0), { 'allow-deletes': true }, NO_TERMINAL)).toBe(true);
		expect(await confirmChanges(APP, comparison(3, true), all, NO_TERMINAL)).toBe(true);
		expect(await confirmChanges(APP, { ...comparison(0), changes: [] }, {}, NO_TERMINAL)).toBe(true);
	});
});
