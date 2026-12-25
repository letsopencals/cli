import { previewConfig } from '../../api/developer-apps';
import { appCommand, CONFIG_OPTION, configFileName } from '../../app-config/config-store';
import { openSession } from '../../apps/api-session';
import { withFileKeys } from '../../apps/explain-refusal';
import { appJson } from '../../apps/linked-app';
import { readSentConfig } from '../../apps/sent-config';
import { comparisonHeading, comparisonLines } from '../../apps/show-comparison';
import { textOption, type Command } from '../../core/command';

export const diff: Command = {
	words: ['app', 'diff'],
	summary: 'Show what a deploy of the configuration file would change',
	options: { config: CONFIG_OPTION },
	async run(context, options) {
		const fileName = configFileName(textOption(options, 'config'));
		const session = await openSession(context);
		const { app, sent } = await readSentConfig(session, fileName);
		const comparison = await previewConfig(session.api, app.id, sent).catch((error) => {
			throw withFileKeys(error, fileName);
		});
		const hasChanges = comparison.changes.length > 0;

		return {
			json: {
				status: hasChanges ? 'changes' : 'no_changes',
				app: appJson(app),
				configFile: fileName,
				...comparison,
			},
			lines: hasChanges
				? [
						...comparisonLines(comparisonHeading(app, comparison), comparison),
						'',
						comparison.blocked.length > 0
							? 'Nothing was changed.'
							: `Nothing was changed. To apply this, run ${appCommand('deploy', fileName)}.`,
					]
				: [`No changes: ${app.name} already has the settings of ${fileName}.`],
		};
	},
};
