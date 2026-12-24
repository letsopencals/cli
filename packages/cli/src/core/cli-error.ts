export const ExitCode = {
	Done: 0,
	Failed: 1,
	WrongUsage: 2,
	NeedsConfirmation: 3,
} as const;

export type ExitCode = (typeof ExitCode)[keyof typeof ExitCode];

/** A failure the person can act on. Its message is a sentence for them; `code` is for scripts. */
export class CliError extends Error {
	override readonly name: string = 'CliError';

	constructor(
		readonly code: string,
		message: string,
		readonly exitCode: ExitCode = ExitCode.Failed,
	) {
		super(message);
	}
}

export class UsageError extends CliError {
	constructor(message: string, code = 'wrong_usage') {
		super(code, message, ExitCode.WrongUsage);
	}
}
