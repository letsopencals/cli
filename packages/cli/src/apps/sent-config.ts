import type { DeveloperApp, SentConfig } from '../api/developer-apps';
import { FILE_SCHEMA } from '../app-config/config-file';
import { readConfigText } from '../app-config/config-store';
import { toDeployableConfig } from '../app-config/convert-config';
import { parseConfig } from '../app-config/parse-config';
import type { ApiSession } from './api-session';
import { findLinkedApp } from './linked-app';

/** The file as a deploy sends it, and the app it is for. */
export async function readSentConfig(
	session: ApiSession,
	fileName: string,
): Promise<{ app: DeveloperApp; sent: SentConfig }> {
	const file = parseConfig(await readConfigText(fileName), fileName);
	const sent = { schema: FILE_SCHEMA, config: toDeployableConfig(file), pulledVersion: file.pulledVersion };

	return { app: await findLinkedApp(session, file.clientId, fileName), sent };
}
