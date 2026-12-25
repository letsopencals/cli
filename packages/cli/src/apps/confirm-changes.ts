import type { AppConfigComparison, DeveloperApp } from '../api/developer-apps';
import { CliError, ExitCode } from '../core/cli-error';
import type { CommandOption, OptionValues } from '../core/command';
import type { Terminal } from '../core/terminal';

/** The options that answer the questions in advance. */
export const CONFIRMATION_OPTIONS = {
	'allow-updates': { type: 'boolean', summary: 'Go on without asking when settings are added or changed' },
	'allow-deletes': { type: 'boolean', summary: 'Go on without asking, also when something is removed' },
} as const satisfies Record<string, CommandOption>;

export const DASHBOARD_EDITS_OPTION = {
	'overwrite-dashboard-edits': {
		type: 'boolean',
		summary: 'Go on without asking when it undoes changes made in the dashboard',
	},
} as const satisfies Record<string, CommandOption>;

/** Everything one comparison has to be asked about, with the option that answers it. */
interface Question {
	option: keyof typeof CONFIRMATION_OPTIONS | keyof typeof DASHBOARD_EDITS_OPTION;
	ask(terminal: Terminal): Promise<boolean>;
}

/**
 * Whether the person agrees with a comparison they were shown. Without a terminal, `confirmation_needed` names the
 * options that are missing. A comparison without changes needs no answer.
 */
export async function confirmChanges(
	{ handle, name }: Pick<DeveloperApp, 'handle' | 'name'>,
	{ changes, removals, dashboardEdits }: AppConfigComparison,
	options: OptionValues,
	terminal: Terminal,
): Promise<boolean> {
	if (changes.length === 0) return true;

	const questions: Question[] = [];
	if (dashboardEdits.length > 0) {
		questions.push({
			option: 'overwrite-dashboard-edits',
			ask: () => terminal.confirm('Undo the changes made in the dashboard?'),
		});
	}
	if (removals > 0) {
		questions.push({ option: 'allow-deletes', ask: () => confirmRemoval(handle ?? name, removals, terminal) });
	} else if (!options['allow-deletes']) {
		questions.push({ option: 'allow-updates', ask: () => terminal.confirm('Apply these changes?') });
	}

	const open = questions.filter(({ option }) => !options[option]);
	if (open.length > 0 && !terminal.isInteractive) throw confirmationNeeded(open.map(({ option }) => `--${option}`));

	for (const question of open) if (!(await question.ask(terminal))) return false;

	return true;
}

async function confirmRemoval(handle: string, removals: number, terminal: Terminal): Promise<boolean> {
	const things = removals === 1 ? '1 thing' : `${removals} things`;
	const answer = await terminal.ask(`This removes ${things}. Type the app's handle, ${handle}, to continue:`);

	return answer.trim() === handle;
}

function confirmationNeeded(options: readonly string[]): CliError {
	return new CliError(
		'confirmation_needed',
		`These changes need a yes, and there is no terminal to ask in. Nothing was changed. To go on without asking, add ${options.join(' ')}.`,
		ExitCode.NeedsConfirmation,
	);
}
