import { once } from 'node:events';
import { createInterface } from 'node:readline';
import type { Output } from './output';

/** The person at the keyboard, if there is one. */
export class Terminal {
	constructor(
		private readonly input: NodeJS.ReadStream,
		private readonly output: Output,
		/** False with `--no-input`, in CI and in a pipe: then nothing may wait for a person. */
		readonly isInteractive: boolean,
	) {}

	/** Only a typed "y" or "yes" confirms. */
	async confirm(question: string): Promise<boolean> {
		const answer = await this.ask(`${question} [y/N]`);

		return /^y(es)?$/i.test(answer.trim());
	}

	/** The typed line, or nothing when the input ends first. */
	private async ask(question: string): Promise<string> {
		// Without readline's own terminal mode, Ctrl+C at the question ends the CLI as it does everywhere else.
		const reader = createInterface({ input: this.input, terminal: false });
		this.output.question(question);

		try {
			const [line] = await Promise.race([once(reader, 'line'), once(reader, 'close').then(() => [''])]);

			return String(line);
		} finally {
			reader.close();
		}
	}
}
