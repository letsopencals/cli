import { ApiClient } from '../api/api-client';
import { readIdentity } from '../api/developer-session';
import type { Command } from '../core/command';
import { table } from '../core/help';
import { requireCredential } from '../credentials/credential';
import { systemLoginStore } from '../credentials/system-login-store';
import { dim } from '../look/line';

export const whoami: Command = {
	words: ['whoami'],
	summary: 'Show who is signed in, and for which organization',
	hasNoTitle: true,
	options: {},
	async run({ server, environment, output }) {
		const logins = systemLoginStore(environment);
		const credential = await requireCredential({ server, environment }, logins);
		const identity = await output.step({ doing: 'Checking the login' }, () =>
			readIdentity(new ApiClient(server.origin, output, credential)),
		);

		const { organization, user, app, expiresAt } = identity;
		const usedToken =
			credential.source === 'environment'
				? 'OPENCALS_DEPLOY_TOKEN'
				: `the login saved in ${logins.describe(server.origin, credential.place)}`;
		const savedIn = credential.source === 'login' ? credential.place : null;
		const rows: [string, string][] = [
			['Server', server.origin],
			[
				'Organization',
				organization.status === 'active' ? organization.name : `${organization.name} (${organization.status})`,
			],
		];
		if (user) rows.push(['Person', user.email]);
		if (app) rows.push(['App', app.name]);
		rows.push(['Using', usedToken], ['Valid until', expiresAt.slice(0, 10)]);

		return {
			json: { server: server.origin, source: credential.source, savedIn, ...identity },
			lines: table(rows),
			view: ['', { rows: rows.map(([name, value]) => [dim(name), value]), indent: 2 }, ''],
		};
	},
};
