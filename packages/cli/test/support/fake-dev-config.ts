import type { AppConfig } from '../../src/app-config/app-config';
import { compareConfigs } from '../../src/app-config/compare-configs';
import { refusal, refusalOf, type FakeApp } from './fake-apps';
import type { Answer } from './fake-opencals';
import { fingerprintOf } from './fake-versions';

const LATEST_SCHEMA = 1;

/** `PUT /cli/apps/:appId/dev-config`: applies a configuration without making a version. */
export function saveDevConfig(app: FakeApp, body: string): Answer {
	const { schema, config } = JSON.parse(body) as { schema: number; config: AppConfig };
	if (schema > LATEST_SCHEMA) {
		const message = `The configuration file's schema is not supported; the latest one is ${LATEST_SCHEMA}`;

		return refusal(400, 'config_schema_unsupported', message, { latest: LATEST_SCHEMA });
	}
	if (app.isUsedOutside) {
		return refusal(
			409,
			'app_installed_outside_organization',
			"The app is listed, or a store none of its organization's members owns has it installed or can still send it data requests after uninstalling it. Use an app of your own for development",
		);
	}
	const refused = refusalOf(config, app.handle);
	if (refused) return refused;

	const changes = compareConfigs(app.config, config);
	app.config = config;
	app.name = config.name;
	const fingerprint = fingerprintOf(config);

	return {
		status: 200,
		body: {
			fingerprint,
			comparison: {
				fingerprint,
				fromVersion: app.currentVersion,
				changes,
				removals: changes.filter(({ kind }) => kind === 'removed').length,
				blocked: [],
				dashboardEdits: [],
				leftAlone: [],
			},
		},
	};
}
