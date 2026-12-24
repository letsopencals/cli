import type { CliError } from './cli-error';
import { mapStrings, type JsonObject } from './json';
import { plainLine, plainText } from './plain-text';

/** What a command found or did: `json` for `--json`, `lines` for people. */
export interface CommandResult {
	json: JsonObject;
	lines: readonly string[];
}

interface TextStream {
	write(text: string): unknown;
}

const DEVELOPER_TOKEN = /\bod[ct]_[A-Za-z0-9_-]{8,}/g;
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
	) {}

	/** Never print this value, wherever it turns up. */
	hide(secret: string): void {
		this.secrets.add(secret);
	}

	message(...lines: readonly string[]): void {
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

	private write(stream: TextStream, lines: readonly string[]): void {
		stream.write(lines.map((line) => `${this.clean(line)}\n`).join(''));
	}

	private clean(line: string): string {
		return this.withoutSecrets(plainLine(line));
	}

	private withoutSecrets(text: string): string {
		let safe = text;
		for (const secret of this.secrets) safe = safe.replaceAll(secret, HIDDEN);

		return safe.replace(DEVELOPER_TOKEN, HIDDEN);
	}
}
