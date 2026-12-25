import { randomBytes } from 'node:crypto';
import type { CreatedApp } from '../api/developer-apps';
import type { Output } from '../core/output';

const TOKEN_KEY_BYTES = 32;

export const ENV_FILE = '.env.local';
export const OWNER_ONLY = 0o600;

interface EnvSettings extends Pick<CreatedApp, 'clientSecret' | 'webhookSecret'> {
	clientId: string;
	apiOrigin: string;
	dashboardOrigin: string;
	appUrl: string;
}

/** The settings of a new app for the developer's own computer, with a new key for the tokens it stores. */
export function writeEnvFile(settings: EnvSettings, output: Output): string {
	const tokenKey = randomBytes(TOKEN_KEY_BYTES).toString('hex');
	output.hide(tokenKey);

	return [
		'# For this computer only: git ignores this file. .env.example describes each setting.',
		`OPENCALS_API_URL=${settings.apiOrigin}`,
		`OPENCALS_DASHBOARD_URL=${settings.dashboardOrigin}`,
		`APP_BASE_URL=${settings.appUrl}`,
		`OPENCALS_CLIENT_ID=${settings.clientId}`,
		`OPENCALS_CLIENT_SECRET=${settings.clientSecret}`,
		`OPENCALS_WEBHOOK_SECRET=${settings.webhookSecret}`,
		`OPENCALS_TOKEN_KEY=${tokenKey}`,
		'',
	].join('\n');
}
