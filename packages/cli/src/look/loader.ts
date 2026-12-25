import { dim, type Span } from './line';
import type { Screen } from './screen';
import { SIGNS } from './signs';

const FRAME_MS = 80;
/** Shorter ones are over before anybody wonders. */
const SECONDS_SHOWN_AFTER_MS = 2_000;
const BAR_WIDTH = 24;

/** One line that shows something is going on. */
export class Loader {
	private readonly startedAt = performance.now();
	private readonly timer: NodeJS.Timeout;
	private frame = 0;
	private part: number | undefined;

	constructor(
		private readonly screen: Screen,
		private readonly text: Span[],
	) {
		this.timer = setInterval(() => this.draw(), FRAME_MS).unref();
		this.draw();
	}

	/** From 0 to 1. */
	progress(part: number): void {
		this.part = Math.min(Math.max(part, 0), 1);
	}

	/** Takes the line away. Returns how long it took, when that is worth telling. */
	end(): Span[] {
		clearInterval(this.timer);
		this.screen.show([]);

		return this.seconds();
	}

	private draw(): void {
		const { loader } = SIGNS;
		const sign = loader[this.frame++ % loader.length] ?? '';

		this.screen.show([[{ text: `${sign} `, color: 'green' }, ...this.text, ...this.bar(), ...this.seconds()]]);
	}

	private bar(): Span[] {
		if (this.part === undefined) return [];
		const filled = Math.round(this.part * BAR_WIDTH);

		return [
			{ text: `  ${SIGNS.filled.repeat(filled)}`, color: 'green' },
			dim(SIGNS.line.repeat(BAR_WIDTH - filled)),
			{ text: `  ${Math.floor(this.part * 100)}%` },
		];
	}

	private seconds(): Span[] {
		const elapsed = performance.now() - this.startedAt;

		return elapsed < SECONDS_SHOWN_AFTER_MS ? [] : [dim(`  ${Math.floor(elapsed / 1000)}s`)];
	}
}
