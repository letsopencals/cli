import type { CliError } from './cli-error';
import { mapStrings, type JsonObject } from './json';
import { plainLine, plainText } from './plain-text';
import { replaceSecrets } from './secrets';

const COLORS = { red: 31, green: 32, yellow: 33 } as const;

/** One line for people. A color only repeats what the text says: it is left out where it can't be shown. */
export type Line = string | { text: string; color: keyof typeof COLORS };

/** What a command found or did: `json` for `--json`, `lines` for people. */
export interface CommandResult {
	json: JsonObject;
	lines: readonly Line[];
}

interface TextStream {
	write(text: string): unknown;
	isTTY?: boolean;
}

const HIDDEN = '[hidden]';

/**
 * The only way the CLI prints. Results go to stdout, everything else to stderr, so `--json` leaves exactly one JSON
 * document on stdout. Whatever the text came from, control characters and secrets are taken out here.
 */
export class Output {
	private readonly secrets = new Set<string>();

	constructor(
		private readonly stdout: TextStream,
		private readonly stderr: TextStream,
		private readonly isJson: boolean,
		/** For terminals only. */
		private readonly allowsColor = false,
	) {}

	/** Never print this value, wherever it turns up. */
	hide(secret: string): void {
		this.secrets.add(secret);
	}

	message(...lines: readonly Line[]): void {
		this.write(this.stderr, lines);
	}

	/** A question the answer is typed after, on the same line. */
	question(text: string): void {
		this.stderr.write(`${this.clean(text)} `);
	}

	result(result: CommandResult): void {
		if (this.isJson) {
			this.writeJson(result.json);
		} else {
			this.write(this.stdout, result.lines);
		}
	}

	error({ code, message }: CliError): void {
		if (this.isJson) {
			this.writeJson({ error: { code, message } });
		}

		this.write(this.stderr, message.split('\n'));
	}

	private writeJson(json: JsonObject): void {
		const safe = mapStrings(json, (text) => this.withoutSecrets(plainText(text)));

		this.stdout.write(`${JSON.stringify(safe, null, 2)}\n`);
	}

	private write(stream: TextStream, lines: readonly Line[]): void {
		stream.write(lines.map((line) => `${this.render(stream, line)}\n`).join(''));
	}

	private render(stream: TextStream, line: Line): string {
		if (typeof line === 'string') return this.clean(line);

		const text = this.clean(line.text);

		return this.allowsColor && stream.isTTY ? `\u001b[${COLORS[line.color]}m${text}\u001b[39m` : text;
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
