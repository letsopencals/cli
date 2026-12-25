import { listApps, readDeveloperApp, type DeveloperApp } from '../api/developer-apps';
import { readIdentity } from '../api/developer-session';
import { appCommand } from '../app-config/config-store';
import { CliError } from '../core/cli-error';
import type { JsonObject } from '../core/json';
import type { ApiSession } from './api-session';

/** The app a configuration file names by its client id, as it is now. */
export async function findLinkedApp(session: ApiSession, clientId: string, fileName: string): Promise<DeveloperApp> {
	return session.source === 'environment'
		? findTokenApp(session, clientId)
		: findOrganizationApp(session, clientId, fileName);
}

/** How `--json` names an app. */
export function appJson({ id, name, handle, clientId }: DeveloperApp): JsonObject {
	return { id, name, handle, clientId };
}

async function findOrganizationApp(
	{ api }: ApiSession,
	clientId: string,
	fileName: string,
): Promise<DeveloperApp> {
	const app = (await listApps(api)).find((candidate) => candidate.clientId === clientId);
	if (app) return readDeveloperApp(api, app.id);

	const { organization } = await readIdentity(api);

	throw new CliError(
		'app_not_found',
		`${organization.name} has no app with the client id ${clientId}, and your login is for ${organization.name}. If the app belongs to another organization, run opencals login and choose that one. To use one of your own apps instead, run ${appCommand('link', fileName)}.`,
	);
}

async function findTokenApp({ api }: ApiSession, clientId: string): Promise<DeveloperApp> {
	const { app } = await readIdentity(api);
	if (app?.clientId === clientId) return readDeveloperApp(api, app.id);

	throw new CliError(
		'app_not_found',
		`The token in OPENCALS_DEPLOY_TOKEN is for ${app ? `the app ${app.name}` : 'another app'}, but the file names an app with the client id ${clientId}. Use a deploy token of that app.`,
	);
}
