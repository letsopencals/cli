import { once } from 'node:events';
import { createInterface } from 'node:readline';
import type { Choice } from '../look/questions';
import { table } from './help';
import { saysYes, type Output } from './output';

interface ChoiceQuestion {
	/** Above the list, where it is only printed. */
	title: string;
	question: string;
	choices: readonly Choice[];
}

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
		return this.output.isRich
			? this.output.confirm(this.input, question)
			: saysYes(await this.readLine(`${question} [y/N]`));
	}

	/** The typed line, or nothing when the input ends first. */
	async ask(question: string): Promise<string> {
		return this.output.isRich ? this.output.ask(this.input, question) : this.readLine(`${question}:`);
	}

	/** One of a list, by its place in it. Undefined when the person takes none. */
	async choose({ title, question, choices }: ChoiceQuestion): Promise<number | undefined> {
		if (this.output.isRich) return this.output.choose(this.input, question, choices);

		this.output.message(
			`${title}:`,
			...table(choices.map(({ name, detail }, index) => [String(index + 1), `${name} (${detail})`])),
		);
		const answer = (await this.readLine(`Which one? [1-${choices.length}]`)).trim();
		const number = /^\d+$/.test(answer) ? Number(answer) : 0;

		return number >= 1 && number <= choices.length ? number - 1 : undefined;
	}

	private async readLine(question: string): Promise<string> {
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
