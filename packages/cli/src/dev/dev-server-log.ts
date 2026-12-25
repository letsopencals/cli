import type { Output } from '../core/output';

const NAME = 'dev';
/** After this, the lines may be what explains the wait. */
const LONGEST_HOLD_MS = 10_000;

/** What the dev server prints. In a terminal it is held back at first, so that it doesn't run through the steps. */
export class DevServerLog {
	private held: string[] | undefined;

	constructor(private readonly output: Output) {
		if (output.isRich) this.held = [];
	}

	readonly add = (line: string): void => {
		if (!this.held) return this.output.programLine(NAME, line);

		if (this.held.length === 0) setTimeout(() => this.show(), LONGEST_HOLD_MS).unref();
		this.held.push(line);
	};

	/** Shows what was held, and everything that comes from now on. */
	show(): void {
		const lines = this.held ?? [];
		this.held = undefined;
		for (const line of lines) this.output.programLine(NAME, line);
	}
}
