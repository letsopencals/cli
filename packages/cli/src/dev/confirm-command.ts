import { join } from 'node:path';
import { CliError, ExitCode } from '../core/cli-error';
import type { CommandContext, OptionValues } from '../core/command';
import { colored, dim } from '../look/line';
import { loginFolder } from '../credentials/login-file';
import { ApprovedCommands, type ProjectCommand } from './approved-commands';

/**
 * Whether the project's command may run. The file it comes from can be somebody else's work, so the person sees and
 * agrees to a command once for each folder. `--no-input` shows it and is the agreement.
 */
export async function confirmCommand(
	project: ProjectCommand,
	{ environment, output, terminal }: CommandContext,
	options: OptionValues,
): Promise<boolean> {
	if (options['no-input']) {
		output.show([`Running ${project.command}`], [[dim('Running '), project.command]]);

		return true;
	}

	const approved = new ApprovedCommands(join(loginFolder(process.platform, environment), 'approved-commands'));
	if (await approved.has(project)) return true;
	if (!terminal.isInteractive) {
		throw new CliError(
			'confirmation_needed',
			`The command under [dev] needs a yes before it runs here for the first time, and there is no terminal to ask in: ${project.command}\nTo run it without asking, add --no-input.`,
			ExitCode.NeedsConfirmation,
		);
	}

	const request = 'This folder wants to run a command on your computer:';
	output.show([request, `  ${project.command}`], ['', request, '', colored('cyan', `  ${project.command}`), '']);
	if (!(await terminal.confirm('Run it, now and the next times?'))) return false;
	await approved.add(project);

	return true;
}
