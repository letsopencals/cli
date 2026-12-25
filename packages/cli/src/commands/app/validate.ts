import { CONFIG_OPTION, configFileName, readConfigText } from '../../app-config/config-store';
import { configNotes } from '../../app-config/convert-config';
import { parseConfig } from '../../app-config/parse-config';
import { textOption, type Command } from '../../core/command';

export const validate: Command = {
	words: ['app', 'validate'],
	summary: 'Check the configuration file, without signing in',
	options: { config: CONFIG_OPTION },
	async run(_context, options) {
		const fileName = configFileName(textOption(options, 'config'));
		const notes = configNotes(parseConfig(await readConfigText(fileName), fileName));

		return {
			json: { status: 'valid', configFile: fileName, notes },
			lines: [`${fileName} is valid.`, ...notes.map((note) => `  ${note}`)],
			view: [
				{ sign: 'done', lines: [`${fileName} is valid.`] },
				...notes.map((note) => ({ sign: 'warning' as const, lines: [note] })),
			],
		};
	},
};
