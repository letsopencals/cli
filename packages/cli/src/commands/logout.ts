import { ApiClient } from '../api/api-client';
import { ApiError } from '../api/api-error';
import { endOwnToken } from '../api/developer-session';
import { CliError } from '../core/cli-error';
import type { Command } from '../core/command';
import type { Output } from '../core/output';
import { hasDeployToken, type Credential } from '../credentials/credential';
import { systemLoginStore } from '../credentials/system-login-store';

export const logout: Command = {
	words: ['logout'],
	summary: 'Sign out: end the saved login on the server and delete it here',
	options: {},
	async run({ server, environment, output }) {
		const logins = systemLoginStore(environment);
		const login = await logins.read(server.origin);

		if (hasDeployToken(environment)) {
			output.message(
				"OPENCALS_DEPLOY_TOKEN is set and stays valid: signing out only ends a saved login. To end the token, remove it on the app's page in the dashboard.",
			);
		}
		if (!login) {
			return {
				json: { server: server.origin, status: 'not_signed_in' },
				lines: [`No login is saved for ${server.origin}. There is nothing to sign out of.`],
			};
		}

		await endLogin(server.origin, { source: 'login', ...login }, output);
		await logins.remove(server.origin, login.place).catch(() => {
			throw new CliError(
				'login_not_deleted',
				`The login has ended on the server, but it couldn't be deleted from ${logins.describe(server.origin, login.place)}. It no longer works; you can delete it yourself.`,
			);
		});

		return {
			json: { server: server.origin, status: 'signed_out' },
			lines: [`Signed out of ${server.origin}.`],
		};
	},
};

/** The local copy is kept when this fails: without it, the CLI couldn't end the login any more. */
async function endLogin(origin: string, login: Credential, output: Output): Promise<void> {
	try {
		await endOwnToken(new ApiClient(origin, output, login));
	} catch (error) {
		if (error instanceof ApiError && error.status === 401) return;
		if (!(error instanceof CliError)) throw error;

		throw new CliError(
			error.code,
			`${error.message}\nYou are still signed in. You can also remove this login under CLI access in the organization's settings.`,
		);
	}
}
