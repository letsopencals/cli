import { createInterface, emitKeypressEvents, type Key } from 'node:readline';
import { eraseRows, render } from './escape';
import { bold, colored, dim, lineWidth, spansOf, type Line, type Span } from './line';
import type { Look } from './look';
import type { Screen } from './screen';
import { SIGNS } from './signs';

const MOST_ROWS = 10;

export interface QuestionPlace {
	input: NodeJS.ReadStream;
	stream: NodeJS.WriteStream;
	screen: Screen;
	look: Look;
}

/** Reads one line, typed after the question. It is taken away again, for the caller to print what it came to. */
export function askLine({ input, stream, screen, look }: QuestionPlace, question: Line): Promise<string> {
	const spans = [colored('cyan', '? '), ...spansOf(question), { text: '  ' }];
	const reader = createInterface({ input, output: stream, terminal: true, historySize: 0 });
	reader.setPrompt(render(spans, look));

	return new Promise((resolve) => {
		let answer: string | undefined;
		reader.on('line', (line) => {
			answer = line;
			reader.close();
		});
		reader.on('SIGINT', () => {
			reader.removeAllListeners('close');
			reader.close();
			stream.write('\n');
			interrupt();
		});
		reader.on('close', () => {
			const typed = lineWidth([...spans, { text: answer ?? '' }]);
			const rows = Math.floor(typed / screen.width) + 1;
			// After Enter the cursor is one row below.
			stream.write(eraseRows(answer === undefined ? rows : rows + 1));
			resolve(answer ?? '');
		});
		reader.prompt();
	});
}

export interface Choice {
	name: string;
	/** Shown dim, and found by the filter too. */
	detail: string;
}

/** Moves through a list with the arrow keys. The number of the chosen one, or undefined after Esc. */
export function chooseFrom(
	{ input, stream, screen }: QuestionPlace,
	question: Line,
	choices: readonly Choice[],
): Promise<number | undefined> {
	const list = new ChoiceList(choices);
	const draw = () => screen.show(list.lines(spansOf(question)));

	return new Promise((resolve) => {
		const finish = (then: () => void) => {
			input.off('keypress', onKey);
			stream.off('resize', draw);
			input.setRawMode(false);
			input.pause();
			screen.show([]);
			then();
		};
		const onKey = (text: string | undefined, key: Key) => {
			if (key.ctrl && key.name === 'c') return finish(interrupt);
			if (key.name === 'escape' || (key.ctrl && key.name === 'd')) return finish(() => resolve(undefined));
			if (key.name === 'return' || key.name === 'enter') {
				const { current } = list;
				if (current !== undefined) finish(() => resolve(current));
				return;
			}
			list.press(text, key);
			draw();
		};

		emitKeypressEvents(input);
		input.setRawMode(true);
		input.resume();
		input.on('keypress', onKey);
		stream.on('resize', draw);
		draw();
	});
}

/** Raw mode turns Ctrl+C into a key, so the CLI ends itself the way the terminal would have. */
function interrupt(): void {
	process.kill(process.pid, 'SIGINT');
}

class ChoiceList {
	private filter = '';
	private position = 0;

	constructor(private readonly choices: readonly Choice[]) {}

	get current(): number | undefined {
		return this.found[this.position];
	}

	press(text: string | undefined, { name, ctrl, meta }: Key): void {
		const { length } = this.found;
		if (name === 'up') this.position = (this.position - 1 + length) % Math.max(length, 1);
		else if (name === 'down') this.position = (this.position + 1) % Math.max(length, 1);
		else if (this.hasFilter && name === 'backspace') this.search(this.filter.slice(0, -1));
		else if (this.hasFilter && text && !ctrl && !meta && /^[^\p{C}]+$/u.test(text)) this.search(this.filter + text);
	}

	lines(question: Span[]): Span[][] {
		const { found } = this;
		const from = Math.min(Math.max(this.position - MOST_ROWS + 3, 0), Math.max(found.length - MOST_ROWS, 0));
		const rows = found.slice(from, from + MOST_ROWS).map((index, row): Span[] => {
			const { name, detail } = this.choices[index] as Choice;
			const isCurrent = from + row === this.position;

			return [
				colored('cyan', isCurrent ? `${SIGNS.current} ` : '  '),
				isCurrent ? { text: name, color: 'cyan', isBold: true } : { text: name },
				dim(`  ${detail}`),
			];
		});
		const left = found.length - from - rows.length;

		return [
			[colored('cyan', '? '), ...question, ...(this.filter ? [{ text: '  ' }, bold(this.filter)] : [])],
			...(rows.length > 0 ? rows : [[dim('  Nothing matches. Backspace takes the last letter away.')]]),
			...(left > 0 ? [[dim(`  and ${left} more`)]] : []),
			[],
			[dim(`  ↑↓ to move, Enter to choose, Esc to leave${this.hasFilter ? '. Type to search' : ''}`)],
		];
	}

	private get hasFilter(): boolean {
		return this.choices.length > MOST_ROWS;
	}

	private get found(): number[] {
		const wanted = this.filter.toLowerCase();

		return [...this.choices.keys()].filter((index) => {
			const { name, detail } = this.choices[index] as Choice;

			return `${name} ${detail}`.toLowerCase().includes(wanted);
		});
	}

	private search(filter: string): void {
		this.filter = filter;
		this.position = 0;
	}
}
