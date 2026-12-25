import { beforeEnding } from './before-ending';
import { eraseRows, HIDE_CURSOR, render, SHOW_CURSOR } from './escape';
import { cutLine, lineWidth, type Span } from './line';
import type { Look } from './look';

export interface TerminalStream {
	write(text: string): unknown;
	columns?: number;
	rows?: number;
}

const DEFAULT_WIDTH = 80;
const ROOM_FOR_KEYS = 3;

/** A terminal with lines at its end that change in place, while everything else is printed above them. */
export class Screen {
	private live: readonly Span[][] = [];
	private drawn: readonly Span[][] = [];
	private forgetEnding: (() => void) | undefined;

	constructor(
		private readonly stream: TerminalStream,
		private readonly look: Look,
	) {}

	get width(): number {
		return this.stream.columns || DEFAULT_WIDTH;
	}

	/** Infinity where it isn't known. */
	get height(): number {
		return this.stream.rows || Infinity;
	}

	print(text: string): void {
		this.stream.write(this.erase() + text + this.draw());
	}

	/** Replaces the lines at the end. An empty list takes them away and gives the cursor back. */
	show(live: readonly Span[][]): void {
		const wasHidden = this.live.length > 0;
		this.live = live;
		const isHidden = live.length > 0;
		if (isHidden && !wasHidden) this.watchTheEnd();
		const cursor = isHidden === wasHidden ? '' : isHidden ? HIDE_CURSOR : SHOW_CURSOR;
		this.stream.write(this.erase() + cursor + this.draw());
		if (!isHidden && wasHidden) this.stopWatching();
	}

	/** A terminal that became narrower has broken the lines, so they can take more rows than were drawn. */
	private erase(): string {
		if (this.live.length === 0 && this.drawn.length === 0) return '';
		const rows = this.drawn.reduce((sum, line) => sum + Math.max(1, Math.ceil(lineWidth(line) / this.width)), 0);
		this.drawn = [];

		return eraseRows(rows);
	}

	/**
	 * Always one row each, also with the ^C that a terminal adds, and never more than there are: only then it is known how
	 * many to take away, and all of them can be reached.
	 */
	private draw(): string {
		this.drawn = this.live.slice(0, this.height).map((line) => cutLine(line, this.width - ROOM_FOR_KEYS));

		return this.drawn.map((line) => render(line, this.look)).join('\n');
	}

	private watchTheEnd(): void {
		this.forgetEnding = beforeEnding(() => this.show([]));
		process.on('SIGTSTP', this.pause);
		process.on('SIGCONT', this.resume);
	}

	private stopWatching(): void {
		this.forgetEnding?.();
		process.off('SIGTSTP', this.pause);
		process.off('SIGCONT', this.resume);
	}

	private readonly pause = (): void => {
		this.stream.write(this.erase() + SHOW_CURSOR);
		process.kill(process.pid, 'SIGSTOP');
	};

	private readonly resume = (): void => {
		this.stream.write(HIDE_CURSOR + this.draw());
	};
}
