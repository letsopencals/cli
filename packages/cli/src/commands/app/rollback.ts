import { ApiError } from '../../api/api-error';
import {
	previewRestore,
	restoreVersion,
	type AppConfigComparison,
	type DeveloperApp,
} from '../../api/developer-apps';
import { appCommand, CONFIG_OPTION, configFileName, readConfigText } from '../../app-config/config-store';
import { openLoginSession } from '../../apps/api-session';
import { applyChanges } from '../../apps/apply-changes';
import { CONFIRMATION_OPTIONS } from '../../apps/confirm-changes';
import { appJson, findLinkedApp } from '../../apps/linked-app';
import { readLinkedClientId } from '../../apps/linked-client-id';
import { CliError, UsageError } from '../../core/cli-error';
import { textOption, type Command } from '../../core/command';

const HIGHEST_VERSION = 2_147_483_647;

export const rollback: Command = {
	words: ['app', 'rollback'],
	summary: 'Go back to an earlier version of the configuration, by making a new one like it',
	positionals: [{ name: 'number', summary: 'The version, from opencals app versions' }],
	options: {
		'keep-permissions': { type: 'boolean', summary: 'Leave the permissions as they are now' },
		...CONFIRMATION_OPTIONS,
		config: CONFIG_OPTION,
	},
	async run(context, options, [text = '']) {
		const fileName = configFileName(textOption(options, 'config'));
		const number = readVersionNumber(text, fileName);
		const clientId = readLinkedClientId(await readConfigText(fileName), fileName);
		const session = await openLoginSession(context, appCommand('rollback', fileName));
		const { api } = session;
		const linkedApp = await context.output.step({ doing: 'Reading the app' }, () =>
			findLinkedApp(session, clientId, fileName),
		);
		const keepPermissions = Boolean(options['keep-permissions']);

		const { app, version, comparison } = await applyChanges(
			{
				app: linkedApp,
				commandName: appCommand(`rollback ${number}`, fileName),
				hints: keepPermissions ? undefined : permissionHints,
				compare: () =>
					previewRestore(api, linkedApp.id, number, { keepPermissions }).catch((error) => {
						throw explainMissingVersion(error, number, linkedApp, fileName);
					}),
				apply: ({ fingerprint }) => restoreVersion(api, linkedApp.id, number, { fingerprint, keepPermissions }),
			},
			options,
			context,
		);

		const lines = version
			? [
					`${app.name} has the settings of version ${number} again, as version ${version.number}.`,
					`${fileName} still has the newer ones. To bring it up to date, run ${appCommand('pull', fileName)}.`,
				]
			: [`No changes: ${app.name} already has the settings of version ${number}.`];

		return {
			json: {
				status: version ? 'rolled_back' : 'no_changes',
				app: appJson(app),
				restoredFrom: number,
				version,
				comparison,
			},
			lines,
			view: [{ sign: 'done', lines }],
		};
	},
};

function readVersionNumber(text: string, fileName: string): number {
	const number = /^[1-9]\d{0,9}$/.test(text) ? Number(text) : 0;
	if (number < 1 || number > HIGHEST_VERSION) {
		throw new UsageError(`The version must be a number, like 12. ${appCommand('versions', fileName)} lists them.`);
	}

	return number;
}

function permissionHints({ changes }: AppConfigComparison): string[] {
	return changes.some(({ field }) => field === 'requestedKeys')
		? ['To leave the permissions as they are now, add --keep-permissions.']
		: [];
}

/** The app was just read, so a 404 is about the version. */
function explainMissingVersion(
	error: unknown,
	number: number,
	{ name }: DeveloperApp,
	fileName: string,
): unknown {
	if (!(error instanceof ApiError) || error.status !== 404) return error;

	return new CliError(
		'version_not_found',
		`${name} has no version ${number}. ${appCommand('versions', fileName)} lists the ones it has.`,
	);
}
