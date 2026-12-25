import { ApiClient } from '../api/api-client';
import { ApiError } from '../api/api-error';
import { endOwnToken } from '../api/developer-session';
import { CliError } from '../core/cli-error';
import type { Command } from '../core/command';
import type { Output } from '../core/output';
import { hasDeployToken } from '../credentials/credential';
import type { LoginStore, SavedLogin } from '../credentials/login-store';
import { systemLoginStore } from '../credentials/system-login-store';

export const logout: Command = {
	words: ['logout'],
	summary: 'Sign out: end the saved login on the server and delete it here',
	options: {},
	async run({ server, environment, output }) {
		const logins = systemLoginStore(environment);
		const { logins: found, problems } = await logins.findAll(server.origin);

		if (hasDeployToken(environment)) {
			output.warn(
				"OPENCALS_DEPLOY_TOKEN is set and stays valid: signing out only ends a saved login. To end the token, remove it on the app's page in the dashboard.",
			);
		}
		await output.step({ doing: 'Signing out' }, async () => {
			for (const login of found) await signOut(login, logins, server.origin, output);
		});
		if (problems[0]) throw found.length > 0 ? incomplete(problems[0]) : problems[0];

		if (found.length === 0) {
			return {
				json: { server: server.origin, status: 'not_signed_in' },
				lines: [`No login is saved for ${server.origin}. There is nothing to sign out of.`],
			};
		}

		return {
			json: { server: server.origin, status: 'signed_out' },
			lines: [`Signed out of ${server.origin}.`],
			view: [{ sign: 'done', lines: [`Signed out of ${server.origin}.`] }],
		};
	},
};

async function signOut(login: SavedLogin, logins: LoginStore, origin: string, output: Output): Promise<void> {
	await endLogin(origin, login, output);
	await logins.remove(origin, login.place).catch(() => {
		throw new CliError(
			'login_not_deleted',
			`The login has ended on the server, but it couldn't be deleted from ${logins.describe(origin, login.place)}. It no longer works; you can delete it yourself.`,
		);
	});
}

function incomplete(problem: CliError): CliError {
	return new CliError(
		problem.code,
		`One login was ended, but another one may be left on this computer.\n${problem.message}`,
	);
}

/** The local copy is kept when this fails: without it, the CLI couldn't end the login any more. */
async function endLogin(origin: string, login: SavedLogin, output: Output): Promise<void> {
	try {
		await endOwnToken(new ApiClient(origin, output, { source: 'login', token: login.token }));
	} catch (error) {
		if (error instanceof ApiError && error.status === 401) return;
		if (!(error instanceof CliError)) throw error;

		throw new CliError(
			error.code,
			`${error.message}\nYou are still signed in. You can also remove this login under CLI access in the organization's settings.`,
		);
	}
}
