import { parseArgs } from 'node:util';
import { UsageError } from './cli-error';
import { commandName, type Command, type CommandOption, type OptionValues } from './command';

/** The options every command takes. */
export const SHARED_OPTIONS = {
	json: { type: 'boolean', summary: 'Print the result as one JSON document' },
	'no-input': { type: 'boolean', summary: 'Never ask anything or open a browser; fail instead' },
	server: { type: 'string', valueName: 'address', summary: 'Use another Opencals server' },
	help: { type: 'boolean', short: 'h', summary: 'Show help' },
	version: { type: 'boolean', short: 'v', summary: 'Show the version' },
} as const satisfies Record<string, CommandOption>;

export interface Invocation {
	command: Command | undefined;
	/** The words given, also when they name no command: `opencals app --help` asks about a group. */
	words: readonly string[];
	/** The words after the command's own. */
	positionals: readonly string[];
	options: OptionValues;
}

/** Works also for arguments that can't be parsed, so that their error can be JSON too. */
export function wantsJson(args: readonly string[]): boolean {
	return args.includes('--json');
}

export function parseInvocation(args: readonly string[], commands: readonly Command[]): Invocation {
	const command = findCommand(args, commands);
	const { values, positionals } = parse(args, command);
	if (!command) return { command, words: positionals, positionals: [], options: values };

	const given = positionals.slice(command.words.length);
	if (!values.help) checkPositionals(command, given);

	return { command, words: positionals, positionals: given, options: values };
}

function checkPositionals(command: Command, given: readonly string[]): void {
	const { positionals = [] } = command;
	const extraWord = given[positionals.length];
	const missing = positionals.slice(given.length).find(({ isOptional }) => !isOptional);

	if (extraWord !== undefined) {
		throw new UsageError(
			`${commandName(command)} doesn't take "${extraWord}". Run ${commandName(command)} --help.`,
		);
	}
	if (missing) {
		throw new UsageError(
			`${commandName(command)} needs <${missing.name}>. Run ${commandName(command)} --help.`,
		);
	}
}

function findCommand(args: readonly string[], commands: readonly Command[]): Command | undefined {
	const options = Object.assign({}, SHARED_OPTIONS, ...commands.map((command) => command.options));
	const { positionals } = parseArgs({ args: [...args], options, allowPositionals: true, strict: false });

	return commands.find((command) => command.words.every((word, index) => positionals[index] === word));
}

function parse(args: readonly string[], command: Command | undefined) {
	const options: Record<string, CommandOption> = { ...SHARED_OPTIONS, ...command?.options };

	try {
		return parseArgs({ args: [...args], options, allowPositionals: true });
	} catch (error) {
		throw new UsageError(describeParseError(error, command));
	}
}

function describeParseError(error: unknown, command: Command | undefined): string {
	const help = `Run ${command ? commandName(command) : 'opencals'} --help to see the options.`;
	const option = error instanceof Error ? /'(-[^' ]+)/.exec(error.message)?.[1] : undefined;
	const code = error instanceof Error && 'code' in error ? error.code : undefined;

	if (option && code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') return `There is no option ${option} here. ${help}`;
	if (option && code === 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE')
		return `The value of ${option} is missing or not allowed. ${help}`;

	return `The options can't be read. ${help}`;
}
