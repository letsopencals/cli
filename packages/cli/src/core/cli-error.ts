import type { Block } from '../look/blocks';

export const ExitCode = {
	Done: 0,
	Failed: 1,
	WrongUsage: 2,
	NeedsConfirmation: 3,
} as const;

export type ExitCode = (typeof ExitCode)[keyof typeof ExitCode];

/** What a box shows of a failure, when that isn't just its message. */
export interface ErrorView {
	title: string;
	content: readonly Block[];
}

/** A failure the person can act on. Its message is a sentence for them; `code` is for scripts. */
export class CliError extends Error {
	override readonly name: string = 'CliError';

	constructor(
		readonly code: string,
		message: string,
		readonly exitCode: ExitCode = ExitCode.Failed,
		readonly view?: ErrorView,
	) {
		super(message);
	}
}

/** Not a problem to solve: the person chose not to go on. */
export class StoppedError extends CliError {}

export class UsageError extends CliError {
	constructor(message: string, code = 'wrong_usage') {
		super(code, message, ExitCode.WrongUsage);
	}
}
