import { ApiError, isRefusal } from '../api/api-error';
import { comparisonOf, type AppConfigComparison, type AppliedConfig, type DeveloperApp } from '../api/developer-apps';
import { optionalText } from '../api/response-reader';
import { CliError, StoppedError } from '../core/cli-error';
import type { CommandContext, OptionValues } from '../core/command';
import { confirmChanges } from './confirm-changes';
import { blockedReasons, comparisonHeading, comparisonLines, comparisonView } from './show-comparison';

/** A change of an app's live configuration: a deploy, or going back to a version. */
export interface ConfigChange {
	app: DeveloperApp;
	/** The command, to name it in messages. */
	commandName: string;
	/** Shown below the comparison, before the question. */
	hints?: (comparison: AppConfigComparison) => string[];
	compare(): Promise<AppConfigComparison>;
	/** Applies exactly the comparison it is given, or nothing. */
	apply(comparison: AppConfigComparison): Promise<AppliedConfig>;
}

/**
 * Shows what a change does, asks, and applies it. When the app changed in between, it starts over with the new
 * comparison. The version is null when there was nothing to change. Returns the app as it is called afterwards.
 */
export async function applyChanges(
	change: ConfigChange,
	options: OptionValues,
	context: CommandContext,
): Promise<AppliedConfig & { app: DeveloperApp }> {
	const { app } = change;
	let comparison = await context.output.step({ doing: 'Comparing with the live settings' }, () => change.compare());
	let answers = options;

	while (comparison.changes.length > 0) {
		await agreeOn(change, comparison, answers, context);

		try {
			const agreed = comparison;
			const applied = await context.output.step({ doing: 'Applying the changes' }, () => change.apply(agreed));

			return { ...applied, app: { ...app, name: nameAfter(applied, app) } };
		} catch (error) {
			const newer = error instanceof ApiError ? comparisonOf(error) : null;
			if (!newer) throw isRefusal(error) ? error : explainLostAnswer(error, change);
			if (!context.terminal.isInteractive) throw changedInBetween(change);

			const news = 'The app was changed in the meantime, so nothing was applied. The changes are now:';
			context.output.show(['', news, ''], ['', { sign: 'warning', lines: [news] }]);
			comparison = newer;
			// The options were an answer to the first comparison.
			answers = {};
		}
	}

	return { app, version: null, comparison };
}

/** The change itself may have renamed the app. */
function nameAfter({ comparison }: AppliedConfig, { name }: DeveloperApp): string {
	return optionalText(comparison.changes.find(({ field }) => field === 'name')?.after) ?? name;
}

async function agreeOn(
	{ app, hints, commandName }: ConfigChange,
	comparison: AppConfigComparison,
	answers: OptionValues,
	{ output, terminal }: CommandContext,
): Promise<void> {
	const heading = comparisonHeading(app, comparison);
	output.show([...comparisonLines(heading, comparison), ''], comparisonView(heading, comparison));

	if (comparison.blocked.length > 0) {
		throw new CliError(
			'changes_blocked',
			['Nothing was changed. Opencals refuses it:', ...blockedReasons(comparison.blocked)].join('\n  '),
		);
	}

	const lines = hints?.(comparison) ?? [];
	if (lines.length > 0) output.message(...lines, '');
	// Not a success: a script must not go on as if it had been applied.
	if (!(await confirmChanges(app, comparison, answers, terminal))) {
		throw new StoppedError('not_confirmed', `Not confirmed. Nothing was changed. Run ${commandName} to start again.`);
	}
}

function changedInBetween({ commandName }: ConfigChange): CliError {
	return new CliError(
		'config_changed',
		`The app was changed while this ran, so nothing was applied. Look at the changes, then run ${commandName} again.`,
	);
}

function explainLostAnswer(error: unknown, { commandName }: ConfigChange): unknown {
	if (!(error instanceof CliError)) return error;

	return new CliError(
		error.code,
		`${error.message}\nThe change may have been applied all the same. Running ${commandName} again is safe: it only applies what is still missing.`,
	);
}
