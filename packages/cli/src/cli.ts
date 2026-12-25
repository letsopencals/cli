import { parseInvocation, wantsJson, type Invocation } from './core/arguments';
import { CliError, ExitCode, UsageError } from './core/cli-error';
import { textOption, type Command } from './core/command';
import { commandHelp, commandHelpView, commandListHelp, commandListView } from './core/help';
import { Output, type CommandResult } from './core/output';
import type { Block } from './look/blocks';
import { chooseServer } from './core/server';
import { lookOf } from './look/look';
import { Terminal } from './core/terminal';
import { CLI_VERSION } from './core/version';

export interface CliProcess {
	args: readonly string[];
	environment: NodeJS.ProcessEnv;
	stdin: NodeJS.ReadStream;
	stdout: NodeJS.WriteStream;
	stderr: NodeJS.WriteStream;
	platform: NodeJS.Platform;
}

/** Runs one command line and returns the exit code. */
export async function runCli(process: CliProcess, commands: readonly Command[]): Promise<ExitCode> {
	const { stdout, stderr, environment, platform } = process;
	const isJson = wantsJson(process.args);
	const output = new Output(stdout, stderr, isJson, {
		stdout: lookOf(stdout, environment, platform, isJson),
		stderr: lookOf(stderr, environment, platform, isJson),
	});

	try {
		output.result(await runInvocation(parseInvocation(process.args, commands), process, commands, output));

		return ExitCode.Done;
	} catch (error) {
		const failure = asCliError(error);
		output.error(failure);

		return failure.exitCode;
	}
}

async function runInvocation(
	{ command, words, positionals, options }: Invocation,
	process: CliProcess,
	commands: readonly Command[],
	output: Output,
): Promise<CommandResult> {
	if (options.version) return { json: { version: CLI_VERSION }, lines: [CLI_VERSION] };
	if (!command) return listCommands(words, commands, Boolean(options.help));
	if (options.help) return helpResult(commandHelp(command), commandHelpView(command));

	const isInteractive = !options['no-input'] && process.stdin.isTTY && process.stderr.isTTY;

	if (!command.hasNoTitle) output.title(command.words.join(' '));

	return command.run(
		{
			server: chooseServer(textOption(options, 'server'), process.environment),
			environment: process.environment,
			output,
			terminal: new Terminal(process.stdin, output, Boolean(isInteractive)),
		},
		options,
		positionals,
	);
}

/** `opencals` shows every command, `opencals app` the ones of that group. */
function listCommands(words: readonly string[], commands: readonly Command[], isHelp: boolean): CommandResult {
	const group = commands.filter((command) => words.every((word, index) => command.words[index] === word));

	if (group.length === 0) {
		throw new UsageError(`There is no command "${words.join(' ')}". Run opencals --help to see the commands.`);
	}
	if (words.length > 0 && !isHelp) {
		throw new UsageError(`"opencals ${words.join(' ')}" needs a command. Run opencals ${words.join(' ')} --help.`);
	}

	return helpResult(commandListHelp(group), commandListView(group));
}

function helpResult(lines: readonly string[], view: readonly Block[]): CommandResult {
	return { json: { help: lines.join('\n') }, lines, view };
}

function asCliError(error: unknown): CliError {
	if (error instanceof CliError) return error;

	const message = error instanceof Error ? error.message : String(error);

	return new CliError(
		'unexpected_error',
		`Something went wrong in the CLI: ${message}\nPlease report it at https://github.com/letsopencals/cli/issues.`,
	);
}
