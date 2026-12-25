import { SHARED_OPTIONS } from './arguments';
import type { Block, Rows } from '../look/blocks';
import { bold, colored } from '../look/line';
import { commandName, type Command, type CommandOption } from './command';

const CI_NOTE = 'In CI, set OPENCALS_DEPLOY_TOKEN to a deploy token instead of signing in.';
const EXIT_CODES = 'Exit codes: 0 done, 1 failed, 2 wrong usage or an invalid file, 3 changes need confirmation';

/** Help for the CLI, or for a group of commands such as `opencals app`. */
export function commandListHelp(commands: readonly Command[]): string[] {
	return [
		'Usage: opencals <command> [options]',
		'',
		'Commands:',
		...table(commands.map((command) => [commandName(command), command.summary])),
		'',
		'Options for every command:',
		...table(optionRows(SHARED_OPTIONS)),
		'',
		CI_NOTE,
		EXIT_CODES,
	];
}

export function commandHelp(command: Command): string[] {
	const { positionals = [] } = command;

	return [
		`Usage: ${usageOf(command)}`,
		'',
		command.summary,
		'',
		...(positionals.length > 0 ? table(positionals.map(({ name, summary }) => [name, summary])).concat('') : []),
		'Options:',
		...table(optionRows({ ...command.options, ...SHARED_OPTIONS })),
		'',
		EXIT_CODES,
	];
}

/** The same for a terminal, with the commands in groups. */
export function commandListView(commands: readonly Command[]): Block[] {
	const isOf = (group: string) => commands.filter(({ words }) => (words.length > 1 ? words[0] : '') === group);
	const width = Math.max(...commands.map((command) => commandName(command).length));
	const groups = [
		{ title: 'Account', group: isOf('') },
		{ title: 'App', group: isOf('app') },
	].filter(({ group }) => group.length > 0);

	return [
		'',
		[bold('Usage'), '  opencals <command> [options]'],
		...groups.flatMap(({ title, group }) =>
			section(
				title,
				group.map((command) => [commandName(command).padEnd(width), command.summary]),
			),
		),
		...section('Options for every command', optionRows(SHARED_OPTIONS)),
		'',
		CI_NOTE,
		EXIT_CODES,
	];
}

export function commandHelpView(command: Command): Block[] {
	const { positionals = [] } = command;

	return [
		'',
		[bold('Usage'), `  ${usageOf(command)}`],
		'',
		command.summary,
		...(positionals.length > 0 ? section('Arguments', positionals.map(({ name, summary }) => [name, summary])) : []),
		...section('Options', optionRows({ ...command.options, ...SHARED_OPTIONS })),
		'',
		EXIT_CODES,
	];
}

function section(title: string, rows: readonly (readonly [string, string])[]): Block[] {
	const shown: Rows = { rows: rows.map(([name, text]) => [colored('cyan', name), text]), indent: 2 };

	return ['', bold(title), shown];
}

function usageOf(command: Command): string {
	const shown = (command.positionals ?? []).map(({ name, isOptional }) => (isOptional ? `[${name}]` : `<${name}>`));

	return `${[commandName(command), ...shown].join(' ')} [options]`;
}

function optionRows(options: Readonly<Record<string, CommandOption>>): [string, string][] {
	return Object.entries(options).map(([name, { valueName, summary }]) => [
		valueName ? `--${name} <${valueName}>` : `--${name}`,
		summary,
	]);
}

export function table(rows: readonly (readonly [string, string])[]): string[] {
	const width = Math.max(...rows.map(([name]) => name.length));

	return rows.map(([name, text]) => `  ${name.padEnd(width)}  ${text}`);
}
