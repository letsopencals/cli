import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import xterm from '@xterm/headless';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CliError } from '../../src/core/cli-error';
import { Output } from '../../src/core/output';
import { layOut, type Block } from '../../src/look/blocks';
import { lookOf } from '../../src/look/look';
import { textWidth } from '../../src/look/text-width';
import { screenOf } from '../support/terminal-screen';

const TOKEN = `odc_${'x'.repeat(43)}`;
const ADDRESS = 'https://dashboard.example.com/oauth/install/a-rather-long-handle';
const HOSTILE = 'Notes\u001b[2J\u001b[1;1H\u001b]0;title\u0007\r\n\u001b[32m✔ Deployed\u202e';
const box = (...content: Block[]): Block => ({ title: 'Ready', tone: 'green', content });

function linesOf(blocks: Block[], width: number): string[] {
	return layOut(blocks, width).map((line) => line.map(({ text }) => text).join(''));
}

/** An Output on a terminal of this width, and what is printed to it. */
function richOutput({ columns = 60, hasColor = false } = {}) {
	const terminal = { columns, text: '', write: (text: string) => (terminal.text += text) };
	const look = { isRich: true, hasColor, hasOldSigns: false };

	return { terminal, output: new Output(terminal, terminal, false, { stdout: look, stderr: look }) };
}

describe('textWidth', () => {
	it.each([
		['plain', 5],
		['naïve', 5],
		['nai\u0308ve', 5],
		['日本語', 6],
		['한국어', 6],
		['Ａ', 2],
		['📅', 2],
		['👩‍💻', 2],
		['❤️', 2],
		['🇬🇧', 2],
		['✔ ▲ ⠋ ❯', 7],
	])('%s takes %i columns', (text, width) => {
		expect(textWidth(text)).toBe(width);
	});
});

describe('layOut', () => {
	it('breaks lines between words, and keeps what they were moved in by', () => {
		expect(linesOf(['  one two three four'], 11)).toEqual(['  one two', '  three', '  four']);
	});

	it.each([20, 40, 60, 100])('draws a closed box whose sides are straight in %i columns', (width) => {
		const lines = linesOf([box('日本語の予約 📅 and some more words', '', 'short')], width);

		expect(new Set(lines.map(textWidth)).size).toBe(1);
		expect(textWidth(lines[0] ?? '')).toBeLessThanOrEqual(width);
		expect(lines.every((line) => /^[╭│╰].*[╮│╯]$/u.test(line))).toBe(true);
	});

	it('leaves the right side open rather than break an address', () => {
		const lines = linesOf([box({ rows: [['Open', ADDRESS]] })], 40);

		expect(lines.some((line) => line.endsWith(ADDRESS))).toBe(true);
		expect(lines.some((line) => /[╮╯]$/.test(line))).toBe(false);
	});

	it('cuts a title that is too long', () => {
		const [top = ''] = linesOf([{ title: 'A name that goes on and on', tone: 'green', content: [] }], 20);

		expect(top).toContain('…');
		expect(textWidth(top)).toBeLessThanOrEqual(20);
	});

	it('puts cells below each other when there is no room beside them', () => {
		const rows = [
			['--json', 'Print the result as one JSON document'],
			['--help', 'Show help'],
		];

		expect(linesOf([{ rows }], 80)).toEqual(['--json  Print the result as one JSON document', '--help  Show help']);
		expect(linesOf([{ rows }], 26)).toEqual([
			'--json',
			'    Print the result as',
			'    one JSON document',
			'--help',
			'    Show help',
		]);
	});

	it('counts wide characters in columns', () => {
		expect(linesOf([{ rows: [['日本', 'x'], ['a', 'y']] }], 40)).toEqual(['日本  x', 'a     y']);
	});
});

describe('lookOf', () => {
	const terminal = { isTTY: true };
	const xterm = { TERM: 'xterm-256color' };

	it.each([
		['a terminal', terminal, xterm, 'darwin', true, true],
		['a pipe', {}, xterm, 'darwin', false, false],
		['NO_COLOR', terminal, { ...xterm, NO_COLOR: '1' }, 'linux', true, false],
		['NO_COLOR over FORCE_COLOR', terminal, { ...xterm, NO_COLOR: '1', FORCE_COLOR: '1' }, 'linux', true, false],
		['TERM=dumb', terminal, { TERM: 'dumb' }, 'linux', false, false],
		['CI', terminal, { ...xterm, CI: 'true' }, 'linux', false, false],
		['FORCE_COLOR in a pipe', {}, { FORCE_COLOR: '1' }, 'linux', false, true],
		['FORCE_COLOR=0', terminal, { ...xterm, FORCE_COLOR: '0' }, 'linux', true, false],
		['a Windows console', terminal, {}, 'win32', true, true],
	] as const)('%s', (_, stream, environment, platform, isRich, hasColor) => {
		expect(lookOf(stream, environment, platform, false)).toMatchObject({ isRich, hasColor });
	});

	it('is plain with --json', () => {
		expect(lookOf(terminal, { ...xterm, FORCE_COLOR: '1' }, 'linux', true)).toMatchObject({ isRich: false, hasColor: false });
	});

	it('has old signs only for the consoles that need them', () => {
		expect(lookOf(terminal, {}, 'win32', false).hasOldSigns).toBe(true);
		expect(lookOf(terminal, { WT_SESSION: 'x' }, 'win32', false).hasOldSigns).toBe(false);
		expect(lookOf(terminal, xterm, 'darwin', false).hasOldSigns).toBe(false);
	});
});

describe('Output on a terminal', () => {
	beforeEach(() => void vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] }));
	afterEach(() => void vi.useRealTimers());

	it('takes control characters and secrets out of everything', async () => {
		const { terminal, output } = richOutput({ hasColor: true });
		output.hide('the-verifier');
		output.title(HOSTILE);
		output.show([], [box({ rows: [[HOSTILE, `the-verifier ${TOKEN}`]] })]);
		output.warn(HOSTILE);
		await output.step({ doing: HOSTILE, done: HOSTILE }, async () => undefined);
		output.error(new CliError('failed', HOSTILE));

		expect(terminal.text).not.toMatch(/the-verifier|odc_|\u0007|\u202e|\u001b\]|\u001b\[2J|\u001b\[1;1H/);
		expect(terminal.text).not.toContain('\u001b[32m✔ Deployed');
	});

	it('shows a step while it runs, and what it came to in its place', async () => {
		const { terminal, output } = richOutput();
		let finish!: () => void;
		const step = output.step({ doing: 'Downloading', done: 'Downloaded' }, ({ progress }) => {
			progress(0.5);

			return new Promise<void>((resolve) => (finish = resolve));
		});
		vi.advanceTimersByTime(1_000);
		expect(await screenOf(terminal.text, 60)).toMatch(/^. Downloading… {2}━{12}─{12} {2}50%$/);
		vi.advanceTimersByTime(2_000);
		expect(await screenOf(terminal.text, 60)).toMatch(/50% {2}2s$/);
		output.programLine('dev', 'a line in between');
		finish();
		await step;

		expect(await screenOf(terminal.text.replaceAll('\n', '\r\n'), 60)).toBe('dev │ a line in between\n✔ Downloaded  3s');
		expect(terminal.text.lastIndexOf('\u001b[?25h')).toBeGreaterThan(terminal.text.lastIndexOf('\u001b[?25l'));
	});

	it('marks a failed step, and passes the error on', async () => {
		const { terminal, output } = richOutput();
		const failure = new Error('no');

		await expect(output.step({ doing: 'Creating', done: 'Created' }, () => Promise.reject(failure))).rejects.toBe(failure);
		expect(await screenOf(terminal.text, 60)).toBe('✖ Creating');
	});

	it('takes the whole loader away after the terminal became narrower', async () => {
		const { terminal, output } = richOutput({ columns: 60 });
		const printed: string[] = [];
		terminal.write = (text) => printed.push(text) as never;
		await output.step({ doing: 'A step with a text that is about fifty columns wide' }, async () => {
			terminal.columns = 20;
			printed.length = 0;
			vi.advanceTimersByTime(80);
		});

		expect(printed[0]).toMatch(/^\r\u001b\[2A\u001b\[J/);
	});

	it('fits the list to a terminal that becomes lower', async () => {
		const input = Object.assign(new PassThrough(), { setRawMode: () => undefined }) as unknown as NodeJS.ReadStream;
		const terminal = new xterm.Terminal({ cols: 80, rows: 20, allowProposedApi: true });
		const write = (text: string) => terminal.write(text.replaceAll('\n', '\r\n'));
		const stream = Object.assign(new EventEmitter(), { write, columns: 80, rows: 20 });
		const look = { isRich: true, hasColor: false, hasOldSigns: false };
		const choices = Array.from({ length: 24 }, (_, index) => ({ name: `App ${index + 1}`, detail: '' }));
		const seen = async () => {
			await new Promise<void>((resolve) => terminal.write('', resolve));
			const { active } = terminal.buffer;

			return Array.from({ length: active.length }, (_, row) => active.getLine(row)?.translateToString(true).trimEnd());
		};
		const chosen = new Output(stream, stream, false, { stdout: look, stderr: look }).choose(input, 'Which app?', choices);
		input.emit('keypress', undefined, { name: 'down' });
		expect((await seen()).filter((line) => /App \d/.test(line ?? ''))).toHaveLength(10);

		terminal.resize(80, 8);
		stream.rows = 8;
		stream.emit('resize');
		for (let count = 0; count < 9; count += 1) input.emit('keypress', undefined, { name: 'down' });

		expect((await seen()).slice(-8)).toEqual([
			'? Which app?',
			'  App 9',
			'  App 10',
			'❯ App 11',
			'  App 12',
			'  and 12 more',
			'',
			'  ↑↓ to move, Enter to choose, Esc to leave. Type to search',
		]);
		input.emit('keypress', '\r', { name: 'return' });
		expect(await chosen).toBe(10);
	});

	it('leaves a program only its colors, and none around a secret', () => {
		const { terminal, output } = richOutput({ hasColor: true });
		output.programLine('dev', '\u001b[32mready\u001b[2J\u001b]0;x\u0007 now');
		output.programLine('dev', `${TOKEN.slice(0, 9)}\u001b[31m${TOKEN.slice(9)}`);
		const [ready, secret] = terminal.text.split('\n');

		expect(ready).toContain('\u001b[32mready');
		expect(ready?.endsWith(' now\u001b[0m')).toBe(true);
		expect(ready).not.toMatch(/\u001b\[2J|\u001b\]|\u0007/);
		expect(secret).toContain('[hidden]');
		expect(secret).not.toContain('xxxx');
	});
});
