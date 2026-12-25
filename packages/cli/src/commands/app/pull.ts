import { CONFIG_OPTION, configFileName, readConfigText } from '../../app-config/config-store';
import { invalidConfig } from '../../app-config/config-problems';
import { inspectConfig } from '../../app-config/parse-config';
import { openSession } from '../../apps/api-session';
import { findLinkedApp } from '../../apps/linked-app';
import { replaceConfig } from '../../apps/replace-config';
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

		const app = await findLinkedApp(await openSession(context), inspected.clientId);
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
				app: { id: app.id, name: app.name, handle: app.handle, clientId: app.clientId },
				configFile: fileName,
				version: app.currentVersion,
				changes,
			},
			lines: [lines[status]],
		};
	},
};
