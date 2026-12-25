import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ENV_FILE } from '../template/env-file';

const SECRET_NAME = 'OPENCALS_CLIENT_SECRET';
const ID_NAME = 'OPENCALS_CLIENT_ID';

/**
 * What the person should know about the project's `.env.local`. The dev server gets the app's client id from the CLI,
 * but its secret can only come from there. None of the values leave this function.
 */
export async function envFileNotes(folder: string, clientId: string): Promise<string[]> {
	const text = await readFile(join(folder, ENV_FILE), 'utf8').catch(() => '');
	const otherId = valueOf(text, ID_NAME);

	if (!valueOf(text, SECRET_NAME) && !process.env[SECRET_NAME]) {
		return [
			`${ENV_FILE} has no ${SECRET_NAME}, so the app can't get access to a store. Make a new client secret on the app's page in the dashboard, and put it there.`,
		];
	}
	if (otherId && otherId !== clientId) {
		return [
			`${ID_NAME} in ${ENV_FILE} is another app's, so the client secret beside it probably is too. Put both of this app there, from its page in the dashboard.`,
		];
	}

	return [];
}

/** Undefined when the name isn't there or has nothing after it, as in a copied `.env.example`. */
function valueOf(text: string, name: string): string | undefined {
	const [, value = ''] = new RegExp(`^[ \\t]*(?:export[ \\t]+)?${name}[ \\t]*=[ \\t]*(.*)$`, 'm').exec(text) ?? [];
	const [, quoted, plain] = /^(?:["'](.*?)["']|([^\s#]*))/.exec(value) ?? [];

	return quoted || plain || undefined;
}
