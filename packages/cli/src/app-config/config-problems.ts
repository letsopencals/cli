import { CliError, ExitCode } from '../core/cli-error';
import { plainLine } from '../core/plain-text';

/** Something wrong in the file. `key` is written as the file has it, like `redirect_urls[1]`. */
export interface ConfigProblem {
	key: string;
	message: string;
}

/** Enough to work with, also when a file that isn't a configuration at all has thousands. */
const MOST_SHOWN = 30;

export function invalidConfig(fileName: string, problems: readonly ConfigProblem[]): CliError {
	return new CliError(
		'invalid_config',
		[`${fileName} isn't valid:`, ...problemLines(problems)].join('\n'),
		ExitCode.WrongUsage,
	);
}

export function problemLines(problems: readonly ConfigProblem[]): string[] {
	const shown = problems.slice(0, MOST_SHOWN).map(({ key, message }) => `  ${plainLine(`${key}: ${message}`)}`);
	const left = problems.length - shown.length;

	return left > 0 ? [...shown, `  and ${left} more`] : shown;
}
