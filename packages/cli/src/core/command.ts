import type { ParseArgsConfig } from 'node:util';
import type { CommandResult, Output } from './output';
import type { Server } from './server';
import type { Terminal } from './terminal';

export interface CommandContext {
	server: Server;
	environment: NodeJS.ProcessEnv;
	output: Output;
	terminal: Terminal;
}

export interface CommandOption {
	type: NonNullable<ParseArgsConfig['options']>[string]['type'];
	short?: string;
	/** Shown in the help after the name of an option that takes a value. */
	valueName?: string;
	summary: string;
}

export type OptionValues = Readonly<Record<string, string | boolean | undefined>>;

/** One command. Adding it to the list in `commands/index.ts` is all it takes to run it and to show it in the help. */
export interface Command {
	/** The words that call it: `['login']`, or `['app', 'deploy']` for `opencals app deploy`. */
	words: readonly string[];
	summary: string;
	/** Its own options, next to the ones every command takes. */
	options: Readonly<Record<string, CommandOption>>;
	run(context: CommandContext, options: OptionValues): Promise<CommandResult>;
}

export function commandName(command: Command): string {
	return `opencals ${command.words.join(' ')}`;
}
