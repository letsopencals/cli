import { listApps, readDeveloperApp, type DeveloperAppSummary } from '../../api/developer-apps';
import { readIdentity } from '../../api/developer-session';
import { appCommand, CONFIG_OPTION, configFileName, findConfigText } from '../../app-config/config-store';
import { inspectConfig } from '../../app-config/parse-config';
import { openLoginSession, type ApiSession } from '../../apps/api-session';
import { appJson, findLinkedApp } from '../../apps/linked-app';
import { replaceConfig } from '../../apps/replace-config';
import { warnAboutUnsavedSettings } from '../../apps/unsaved-settings';
import { CliError, StoppedError, UsageError } from '../../core/cli-error';
import { textOption, type Command, type CommandContext } from '../../core/command';

export const link: Command = {
	words: ['app', 'link'],
	summary: 'Link this folder to an app you have, and write its settings into the configuration file',
	options: {
		'client-id': {
			type: 'string',
			valueName: 'id',
			summary: "The app's client id, instead of choosing from a list",
		},
		config: CONFIG_OPTION,
	},
	async run(context, options) {
		const fileName = configFileName(textOption(options, 'config'));
		const clientId = textOption(options, 'client-id');
		if (clientId === undefined && !context.terminal.isInteractive) {
			throw new UsageError('Without a terminal, name the app with --client-id <id>.');
		}

		const text = await findConfigText(fileName);
		const existing = text === null ? null : { text, inspected: inspectConfig(text, fileName) };
		const session = await openLoginSession(context, appCommand('link', fileName));
		const chosen = clientId === undefined ? await chooseApp(session, context, fileName) : undefined;
		const app = await context.output.step({ doing: 'Reading the app' }, () =>
			chosen ? readDeveloperApp(session.api, chosen.id) : findLinkedApp(session, clientId ?? '', fileName),
		);
		await warnAboutUnsavedSettings(session, app, existing && fileName, context.output);
		const { status } = await replaceConfig(fileName, existing, app, context);
		const isKept = status === 'kept';

		const lines = isKept
			? [`Nothing was changed in ${fileName}.`]
			: [
					`${fileName} is linked to ${app.name}.`,
					`For local work, OPENCALS_CLIENT_ID in .env.local must be ${app.clientId}, with a client secret of that app.`,
				];

		return {
			json: {
				status: isKept ? 'kept' : 'linked',
				app: appJson(app),
				configFile: fileName,
			},
			lines,
			view: [{ sign: isKept ? 'warning' : 'done', lines }],
		};
	},
};

async function chooseApp(
	{ api }: ApiSession,
	{ output, terminal }: CommandContext,
	fileName: string,
): Promise<DeveloperAppSummary> {
	const { organization, apps } = await output.step({ doing: 'Reading your apps' }, async () => {
		const { organization } = await readIdentity(api);

		return { organization, apps: (await listApps(api)).filter(({ clientId }) => clientId) };
	});
	if (apps.length === 0) {
		throw new CliError('no_apps', `${organization.name} has no apps yet. Run ${appCommand('init', fileName)} to create one.`);
	}

	const index = await terminal.choose({
		title: `Apps of ${organization.name}`,
		question: `Which app of ${organization.name}?`,
		choices: apps.map(({ name, handle }) => ({ name, detail: handle ?? '' })),
	});
	const app = index === undefined ? undefined : apps[index];
	if (!app) {
		throw output.isRich
			? new StoppedError('no_app_chosen', 'No app was chosen. Nothing was changed.')
			: new CliError('no_app_chosen', `Type a number from 1 to ${apps.length}. Nothing was changed.`);
	}

	return app;
}
