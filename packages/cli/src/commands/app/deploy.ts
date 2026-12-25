import { deployConfig, previewConfig } from '../../api/developer-apps';
import { appCommand, CONFIG_OPTION, configFileName } from '../../app-config/config-store';
import { openSession } from '../../apps/api-session';
import { applyChanges } from '../../apps/apply-changes';
import { CONFIRMATION_OPTIONS, DASHBOARD_EDITS_OPTION } from '../../apps/confirm-changes';
import { withFileKeys } from '../../apps/explain-refusal';
import { appJson } from '../../apps/linked-app';
import { readSentConfig } from '../../apps/sent-config';
import { UsageError } from '../../core/cli-error';
import { textOption, type Command, type OptionValues } from '../../core/command';
import { holdsSecret } from '../../core/secrets';

const LONGEST_MESSAGE = 200;
/** Where GitHub, GitLab, Bitbucket, CircleCI and Vercel put the commit they run for. */
const COMMIT_VARIABLES = [
	'GITHUB_SHA',
	'CI_COMMIT_SHA',
	'BITBUCKET_COMMIT',
	'CIRCLE_SHA1',
	'VERCEL_GIT_COMMIT_SHA',
];
const COMMIT = /^[\da-f]{7,64}$/i;

export const deploy: Command = {
	words: ['app', 'deploy'],
	summary: 'Apply the configuration file to the app: show the changes, ask, and make a new version',
	options: {
		message: { type: 'string', valueName: 'text', summary: 'Why, for the list of versions' },
		...CONFIRMATION_OPTIONS,
		...DASHBOARD_EDITS_OPTION,
		config: CONFIG_OPTION,
	},
	async run(context, options) {
		const fileName = configFileName(textOption(options, 'config'));
		const message = readMessage(options);
		const commit = findCommit(context.environment);
		const session = await openSession(context);
		const { app: linkedApp, sent } = await context.output.step({ doing: `Reading ${fileName} and the app` }, () =>
			readSentConfig(session, fileName),
		);

		const { app, version, comparison } = await applyChanges(
			{
				app: linkedApp,
				commandName: appCommand('deploy', fileName),
				compare: () => previewConfig(session.api, linkedApp.id, sent),
				// What was shown was agreed to, so only this comparison's removals and dashboard edits are let through.
				apply: ({ fingerprint, removals, dashboardEdits }) =>
					deployConfig(session.api, linkedApp.id, {
						...sent,
						fingerprint,
						allowDeletes: removals > 0,
						overwriteDashboardEdits: dashboardEdits.length > 0,
						message,
						commit,
					}),
			},
			options,
			context,
		).catch((error) => {
			throw withFileKeys(error, fileName);
		});

		const line = version
			? `Deployed. ${app.name} is at version ${version.number} now.`
			: `No changes: ${app.name} already has the settings of ${fileName}.`;

		return {
			json: {
				status: version ? 'deployed' : 'no_changes',
				app: appJson(app),
				configFile: fileName,
				version,
				comparison,
			},
			lines: [line],
			view: [{ sign: 'done', lines: [line] }],
		};
	},
};

function readMessage(options: OptionValues): string | undefined {
	const message = textOption(options, 'message')?.trim();
	if (!message) return undefined;
	if (message.length > LONGEST_MESSAGE) {
		throw new UsageError(`--message can have at most ${LONGEST_MESSAGE} characters.`);
	}
	if (holdsSecret(message)) throw new UsageError('--message holds a secret. Nothing was deployed.');

	return message;
}

function findCommit(environment: NodeJS.ProcessEnv): string | undefined {
	return COMMIT_VARIABLES.map((name) => environment[name]).find((value) => value && COMMIT.test(value));
}
