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

/** A word after the command's own ones, such as the folder of `opencals app init my-app`. */
export interface CommandPositional {
	name: string;
	summary: string;
	/** Only the last ones may be. */
	isOptional?: boolean;
}

export type OptionValues = Readonly<Record<string, string | boolean | undefined>>;

/** One command. Adding it to the list in `commands/index.ts` is all it takes to run it and to show it in the help. */
export interface Command {
	/** The words that call it: `['login']`, or `['app', 'deploy']` for `opencals app deploy`. */
	words: readonly string[];
	summary: string;
	/** It only shows something, so its name isn't put above that. */
	hasNoTitle?: boolean;
	/** Its own options, next to the ones every command takes. */
	options: Readonly<Record<string, CommandOption>>;
	/** The words it takes after its own, in order. */
	positionals?: readonly CommandPositional[];
	/** `positionals` holds what was given for them. The required ones are always there. */
	run(context: CommandContext, options: OptionValues, positionals: readonly string[]): Promise<CommandResult>;
}

/** An option's value, for the options that take one. */
export function textOption(options: OptionValues, name: string): string | undefined {
	const value = options[name];

	return typeof value === 'string' ? value : undefined;
}

export function commandName(command: Command): string {
	return `opencals ${command.words.join(' ')}`;
}
