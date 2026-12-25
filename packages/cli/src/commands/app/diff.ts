import { previewConfig } from '../../api/developer-apps';
import { appCommand, CONFIG_OPTION, configFileName } from '../../app-config/config-store';
import { openSession } from '../../apps/api-session';
import { withFileKeys } from '../../apps/explain-refusal';
import { appJson } from '../../apps/linked-app';
import { readSentConfig } from '../../apps/sent-config';
import { comparisonHeading, comparisonLines, comparisonView } from '../../apps/show-comparison';
import { textOption, type Command } from '../../core/command';

export const diff: Command = {
	words: ['app', 'diff'],
	summary: 'Show what a deploy of the configuration file would change',
	options: { config: CONFIG_OPTION },
	async run(context, options) {
		const fileName = configFileName(textOption(options, 'config'));
		const session = await openSession(context);
		const { app, comparison } = await context.output.step({ doing: `Comparing ${fileName} with the app` }, async () => {
			const { app, sent } = await readSentConfig(session, fileName);
			const comparison = await previewConfig(session.api, app.id, sent).catch((error) => {
				throw withFileKeys(error, fileName);
			});

			return { app, comparison };
		});
		const hasChanges = comparison.changes.length > 0;
		const heading = comparisonHeading(app, comparison);
		const next =
			comparison.blocked.length > 0
				? 'Nothing was changed.'
				: `Nothing was changed. To apply this, run ${appCommand('deploy', fileName)}.`;
		const noChanges = `No changes: ${app.name} already has the settings of ${fileName}.`;

		return {
			json: {
				status: hasChanges ? 'changes' : 'no_changes',
				app: appJson(app),
				configFile: fileName,
				...comparison,
			},
			lines: hasChanges ? [...comparisonLines(heading, comparison), '', next] : [noChanges],
			view: hasChanges ? [...comparisonView(heading, comparison), next] : [{ sign: 'done', lines: [noChanges] }],
		};
	},
};
