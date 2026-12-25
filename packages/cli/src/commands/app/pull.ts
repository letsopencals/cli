import { CONFIG_OPTION, configFileName, readConfigText } from '../../app-config/config-store';
import { invalidConfig } from '../../app-config/config-problems';
import { inspectConfig } from '../../app-config/parse-config';
import { openSession } from '../../apps/api-session';
import { appJson, findLinkedApp } from '../../apps/linked-app';
import { replaceConfig } from '../../apps/replace-config';
import { warnAboutUnsavedSettings } from '../../apps/unsaved-settings';
import { textOption, type Command } from '../../core/command';

export const pull: Command = {
	words: ['app', 'pull'],
	summary: "Write the app's live settings into the configuration file, for example after a change in the dashboard",
	options: { config: CONFIG_OPTION },
	async run(context, options) {
		const fileName = configFileName(textOption(options, 'config'));
		const text = await readConfigText(fileName);
		const inspected = inspectConfig(text, fileName);
		if (!inspected.clientId) throw invalidConfig(fileName, inspected.problems);

		const session = await openSession(context);
		const { clientId } = inspected;
		const app = await context.output.step({ doing: 'Reading the live settings' }, () =>
			findLinkedApp(session, clientId, fileName),
		);
		await warnAboutUnsavedSettings(session, app, fileName, context.output);
		const { status, changes } = await replaceConfig(fileName, { text, inspected }, app, context);
		const version = app.currentVersion === null ? '' : `, version ${app.currentVersion}`;
		const lines = {
			written: `${fileName} has the live settings of ${app.name} now${version}.`,
			kept: `Nothing was changed in ${fileName}.`,
			up_to_date: `${fileName} already has the live settings of ${app.name}${version}.`,
		};

		return {
			json: {
				status,
				app: appJson(app),
				configFile: fileName,
				version: app.currentVersion,
				changes,
			},
			lines: [lines[status]],
			view: [{ sign: status === 'kept' ? 'warning' : 'done', lines: [lines[status]] }],
		};
	},
};
