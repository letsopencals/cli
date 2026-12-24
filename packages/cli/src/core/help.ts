import { SHARED_OPTIONS } from './arguments';
import { commandName, type Command, type CommandOption } from './command';

const EXIT_CODES = 'Exit codes: 0 done, 1 failed, 2 wrong usage, 3 changes need confirmation';

/** Help for the CLI, or for a group of commands such as `opencals app`. */
export function commandListHelp(commands: readonly Command[]): string[] {
	return [
		'Usage: opencals <command> [options]',
		'',
		'Commands:',
		...table(commands.map((command) => [commandName(command), command.summary])),
		'',
		'Options for every command:',
		...optionTable(SHARED_OPTIONS),
		'',
		'In CI, set OPENCALS_DEPLOY_TOKEN to a deploy token instead of signing in.',
		EXIT_CODES,
	];
}

export function commandHelp(command: Command): string[] {
	return [
		`Usage: ${commandName(command)} [options]`,
		'',
		command.summary,
		'',
		'Options:',
		...optionTable({ ...command.options, ...SHARED_OPTIONS }),
		'',
		EXIT_CODES,
	];
}

function optionTable(options: Readonly<Record<string, CommandOption>>): string[] {
	return table(
		Object.entries(options).map(([name, { valueName, summary }]) => [
			valueName ? `--${name} <${valueName}>` : `--${name}`,
			summary,
		]),
	);
}

export function table(rows: readonly (readonly [string, string])[]): string[] {
	const width = Math.max(...rows.map(([name]) => name.length));

	return rows.map(([name, text]) => `  ${name.padEnd(width)}  ${text}`);
}
