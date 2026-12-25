import { layOut, type Block } from '../look/blocks';
import { render, withOwnColors } from '../look/escape';
import { bold, colored, dim, spansOf, type Line } from '../look/line';
import { Loader } from '../look/loader';
import { PLAIN_LOOK, type Look } from '../look/look';
import { askLine, chooseFrom, type Choice, type QuestionPlace } from '../look/questions';
import { Screen, type TerminalStream } from '../look/screen';
import { SIGNS } from '../look/signs';
import { StoppedError, type CliError } from './cli-error';
import { mapStrings, type JsonObject, type JsonValue } from './json';
import { plainLine, plainText } from './plain-text';
import { replaceSecrets } from './secrets';

/** What a command found or did: `json` for `--json`, `lines` for people. */
export interface CommandResult {
	json: JsonObject;
	lines: readonly Line[];
	/** What a terminal shows instead of `lines`. */
	view?: readonly Block[];
}

interface Step {
	/** In the present: "Creating Meeting Notes". */
	doing: string;
	/** What is shown where there are no loaders. */
	plain?: string;
}

/** The step's line while it runs. */
export interface RunningStep {
	/** How much is done, from 0 to 1. */
	progress(part: number): void;
}

const HIDDEN = '[hidden]';
const PLAIN_LOOKS = { stdout: PLAIN_LOOK, stderr: PLAIN_LOOK };

/**
 * The only way the CLI prints. Results go to stdout, everything else to stderr, so `--json` leaves exactly one JSON
 * document on stdout. Whatever the text came from, control characters and secrets are taken out here, before it is laid
 * out and styled.
 */
export class Output {
	private readonly secrets = new Set<string>();
	/** The person's terminal, where it can show more than lines of text. */
	private readonly screen: Screen | undefined;
	private loader: Loader | undefined;
	private isAfterBlank = true;

	constructor(
		private readonly stdout: TerminalStream,
		private readonly stderr: TerminalStream,
		private readonly isJson: boolean,
		private readonly looks: Readonly<Record<'stdout' | 'stderr', Look>> = PLAIN_LOOKS,
	) {
		if (looks.stderr.isRich) this.screen = new Screen(stderr, looks.stderr);
	}

	/** Whether there are loaders and boxes. */
	get isRich(): boolean {
		return this.screen !== undefined;
	}

	get hasColor(): boolean {
		return this.looks.stderr.hasColor;
	}

	/** Never print this value, wherever it turns up. */
	hide(secret: string): void {
		this.secrets.add(secret);
	}

	message(...lines: readonly Line[]): void {
		this.show(lines, lines);
	}

	/** Prints `view` where there are boxes, and `lines` everywhere else. */
	show(lines: readonly Line[], view: readonly Block[]): void {
		if (this.screen) this.printBlocks('stderr', view);
		else if (lines.length > 0) this.printLines('stderr', lines);
	}

	/** Something to know that stops nothing. */
	warn(...lines: readonly string[]): void {
		if (lines.length > 0) this.show(lines, [{ sign: 'warning', lines }]);
	}

	/** The name of the command, above everything it does. */
	title(commandWords: string): void {
		this.show([], ['', [colored('green', SIGNS.brand), bold(' Opencals'), dim(`  ${commandWords}`)], '']);
	}

	/**
	 * Runs `work` with a loader. Then `done` takes the loader's place, or the step disappears without it: something else
	 * tells the result. A step that is still running when the next one starts, or a question is asked, is never told.
	 */
	async step<Result>(
		{ doing, plain, done }: Step & { done?: string | ((result: Result) => string) },
		work: (step: RunningStep) => Promise<Result>,
	): Promise<Result> {
		const loader = this.startLoader({ doing, plain });
		const isCurrent = () => loader !== undefined && loader === this.loader;

		try {
			const result = await work({ progress: (part) => loader?.progress(part) });
			if (isCurrent()) this.endLoader(done && { sign: 'done', text: typeof done === 'string' ? done : done(result) });

			return result;
		} catch (error) {
			if (isCurrent()) this.endLoader(done && { sign: 'failed', text: doing });

			throw error;
		}
	}

	/** A line of a program that runs next to the CLI, with its name in front so that nobody takes it for the CLI's. */
	programLine(name: string, line: string): void {
		if (!this.screen) return this.printLines('stderr', [labelled(name, line)]);

		const look = this.looks.stderr;
		const label = render([dim(`${name} ${SIGNS.side} `)], look);
		const plain = this.clean(line);
		// Between the colors only a part of a secret would be seen, and not recognized.
		const isPlain = !look.hasColor || plain.includes(HIDDEN);
		this.screen.print(`${label}${isPlain ? plain : withOwnColors(line, (text) => this.clean(text))}\n`);
		this.isAfterBlank = false;
	}

	/** A question the answer is typed after, on the same line. */
	question(text: string): void {
		this.stderr.write(`${this.clean(text)} `);
	}

	/** Asks in the terminal, and leaves the question with its answer. */
	async ask(input: NodeJS.ReadStream, question: string): Promise<string> {
		const text = this.clean(question);
		const answer = await askLine(this.questionPlace(input), { text });
		this.printAnswer(text, answer.trim());

		return answer;
	}

	/** Only a typed "y" or "yes" confirms. */
	async confirm(input: NodeJS.ReadStream, question: string): Promise<boolean> {
		const text = this.clean(question);
		const isYes = saysYes(await askLine(this.questionPlace(input), [{ text }, dim('  (y/N)')]));
		this.printAnswer(text, isYes ? 'yes' : 'no');

		return isYes;
	}

	/** The number of the chosen one, or undefined when the person leaves. */
	async choose(input: NodeJS.ReadStream, question: string, choices: readonly Choice[]): Promise<number | undefined> {
		const text = this.clean(question);
		const shown = choices.map(({ name, detail }) => ({ name: this.clean(name), detail: this.clean(detail) }));
		const index = await chooseFrom(this.questionPlace(input), { text }, shown);
		if (index !== undefined) this.printAnswer(text, shown[index]?.name ?? '');

		return index;
	}

	result({ json, lines, view }: CommandResult): void {
		this.endLoader();
		if (this.isJson) this.writeJson(json);
		else if (this.looks.stdout.isRich) this.printBlocks('stdout', view ?? lines);
		else this.printLines('stdout', lines);
	}

	error(error: CliError): void {
		const { code, message, view } = error;
		this.endLoader();
		if (this.isJson) this.writeJson({ error: { code, message } });

		const lines = message.split('\n');
		if (error instanceof StoppedError) return this.warn(...lines);

		const title = `${SIGNS.failed} ${view?.title ?? 'Error'}`;
		this.show(lines, ['', { title, tone: 'red', content: view?.content ?? lines }]);
	}

	private startLoader({ doing, plain }: Step): Loader | undefined {
		if (!this.screen) {
			if (plain) this.printLines('stderr', [plain]);

			return undefined;
		}

		this.endLoader();
		this.loader = new Loader(this.screen, [{ text: `${this.clean(doing)}…` }]);

		return this.loader;
	}

	private endLoader(ending?: { sign: 'done' | 'failed'; text: string } | '' | undefined): void {
		const seconds = this.loader?.end() ?? [];
		this.loader = undefined;
		if (ending) this.printBlocks('stderr', [{ sign: ending.sign, lines: [[ending.text, ...seconds]] }]);
	}

	private questionPlace(input: NodeJS.ReadStream): QuestionPlace {
		if (!this.screen) throw new Error('There is no terminal to ask in');
		this.endLoader();

		return { input, stream: this.stderr as NodeJS.WriteStream, screen: this.screen, look: this.looks.stderr };
	}

	private printAnswer(question: string, answer: string): void {
		this.printBlocks('stderr', [{ sign: 'done', lines: [[{ text: question }, colored('cyan', `  ${answer}`)]] }]);
	}

	private printLines(stream: 'stdout' | 'stderr', lines: readonly Line[]): void {
		const text = lines.map((line) => `${render(spansOf(this.cleaned(line)), this.looks[stream])}\n`).join('');

		this[stream].write(text);
	}

	/** Two blank lines never follow each other, so every block can ask for one of its own. */
	private printBlocks(stream: 'stdout' | 'stderr', blocks: readonly Block[]): void {
		const lines = layOut(this.cleaned(blocks), this[stream].columns || 80).filter((line) => {
			const isBlank = line.every(({ text }) => !text.trim());
			const isRepeated = isBlank && this.isAfterBlank;
			this.isAfterBlank = isBlank;

			return !isRepeated;
		});
		const text = lines.map((line) => `${render(line, this.looks[stream])}\n`).join('');

		if (stream === 'stderr' && this.screen) this.screen.print(text);
		else this[stream].write(text);
	}

	private writeJson(json: JsonObject): void {
		const safe = mapStrings(json, (text) => this.withoutSecrets(plainText(text)));

		this.stdout.write(`${JSON.stringify(safe, null, 2)}\n`);
	}

	/** Lines and blocks are plain data, so their texts can be reached like those of a JSON document. */
	private cleaned<Shown extends Block | readonly Block[]>(shown: Shown): Shown {
		return mapStrings(shown as unknown as JsonValue, (text) => this.clean(text)) as unknown as Shown;
	}

	private clean(line: string): string {
		return this.withoutSecrets(plainLine(line));
	}

	private withoutSecrets(text: string): string {
		let safe = text;
		for (const secret of this.secrets) safe = safe.replaceAll(secret, HIDDEN);

		return replaceSecrets(safe, HIDDEN);
	}
}

export function saysYes(answer: string): boolean {
	return /^y(es)?$/i.test(answer.trim());
}

/** A program's line where only text can be shown. */
export function labelled(label: string, line: string): string {
	return `${label} | ${line}`;
}
