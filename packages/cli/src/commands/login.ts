import { ApiClient } from '../api/api-client';
import { ApiError } from '../api/api-error';
import { readIdentity, type DeveloperIdentity } from '../api/developer-session';
import { UsageError } from '../core/cli-error';
import { textOption, type Command, type CommandContext, type OptionValues } from '../core/command';
import type { CommandResult, Output } from '../core/output';
import { chooseDashboard } from '../core/server';
import { hasDeployToken } from '../credentials/credential';
import type { LoginPlace, LoginStore, SavedLogin } from '../credentials/login-store';
import { systemLoginStore } from '../credentials/system-login-store';
import { signInWithBrowser } from '../login/browser-sign-in';
import { keepLogin } from '../login/keep-login';
import { untilInterrupted } from '../login/until-interrupted';
import { dim } from '../look/line';

const LOWEST_PORT = 1024;
const HIGHEST_PORT = 65_535;

/** Problems with the saved login that a new one solves. */
const SOLVED_BY_NEW_LOGIN = new Set(['keychain_unavailable', 'login_damaged', 'login_file_not_private']);

export const login: Command = {
	words: ['login'],
	summary: 'Sign in for one organization, by approving this computer in the browser',
	options: {
		port: {
			type: 'string',
			valueName: 'number',
			summary: 'Wait for the browser on this port, for example to forward it over SSH',
		},
		dashboard: { type: 'string', valueName: 'address', summary: 'The dashboard that belongs to --server' },
	},
	async run(context, options) {
		const { server, environment, output, terminal } = context;
		if (!terminal.isInteractive) {
			throw new UsageError(
				"Signing in needs a terminal and a browser. In CI, set OPENCALS_DEPLOY_TOKEN to a deploy token from the app's page in the dashboard instead.",
				'terminal_required',
			);
		}

		const port = readPort(options);
		const dashboardOrigin = chooseDashboard(server, textOption(options, 'dashboard'), environment);
		const logins = systemLoginStore(environment);
		const earlier = await findEarlierLogins(logins, server.origin, output);
		const [saved] = earlier;
		const identity =
			saved && (await output.step({ doing: 'Checking the saved login' }, () => readLiveIdentity(saved, server.origin, output)));
		if (identity && !(await confirmReplacing(identity, context))) return keptResult(identity, server.origin);

		return untilInterrupted(async (stop) => {
			const api = new ApiClient(server.origin, output);
			const newLogin = await signInWithBrowser({ api, dashboardOrigin, port, output, stop });
			const { token } = newLogin;
			const place = await keepLogin({ token, earlier, logins, origin: server.origin, output, stop });

			explainPlace(place, logins, context);

			const signedIn = `Signed in to ${server.origin}: ${describePerson(newLogin)}.`;
			const savedIn = `The login is saved in ${logins.describe(server.origin, place)}.`;

			return {
				json: {
					server: server.origin,
					status: 'signed_in',
					replaced: Boolean(identity),
					organization: newLogin.organization,
					user: newLogin.user,
					expiresAt: newLogin.expiresAt,
					savedIn: place,
				},
				lines: [signedIn, savedIn],
				view: [{ sign: 'done', lines: [signedIn, dim(savedIn)] }],
			};
		});
	},
};

function readPort({ port }: OptionValues): number {
	if (port === undefined) return 0;

	const number = /^\d{4,5}$/.test(String(port)) ? Number(port) : 0;
	if (number < LOWEST_PORT || number > HIGHEST_PORT) {
		throw new UsageError(`--port must be a number from ${LOWEST_PORT} to ${HIGHEST_PORT}.`);
	}

	return number;
}

async function findEarlierLogins(logins: LoginStore, origin: string, output: Output): Promise<SavedLogin[]> {
	const { logins: earlier, problems } = await logins.findAll(origin);
	const unsolved = problems.find(({ code }) => !SOLVED_BY_NEW_LOGIN.has(code));
	if (unsolved) throw unsolved;

	if (problems.length > 0) {
		output.warn(
			"An earlier login on this computer can't be read, so it can't be ended either. If there was one, remove it under CLI access in the organization's settings.",
		);
	}

	return earlier;
}

/** Null when the login has ended: then there is nothing to ask about or to end. */
async function readLiveIdentity(login: SavedLogin, origin: string, output: Output): Promise<DeveloperIdentity | null> {
	try {
		return await readIdentity(new ApiClient(origin, output, { source: 'login', ...login }));
	} catch (error) {
		if (error instanceof ApiError && error.status === 401) return null;

		throw error;
	}
}

async function confirmReplacing(
	identity: DeveloperIdentity,
	{ server, output, terminal }: CommandContext,
): Promise<boolean> {
	output.message(`You are already signed in to ${server.origin}: ${describePerson(identity)}.`);

	return terminal.confirm('Replace this login with a new one?');
}

function explainPlace(place: LoginPlace, logins: LoginStore, { server, environment, output }: CommandContext): void {
	if (place === 'file' && process.platform !== 'win32') {
		output.warn("The system keychain couldn't be used, so the login is in a file that only you can read.");
	}
	if (hasDeployToken(environment)) {
		output.warn(
			'OPENCALS_DEPLOY_TOKEN is set, so commands use that token and not this login. Unset it to use the login.',
		);
	}
}

function keptResult(identity: DeveloperIdentity, origin: string): CommandResult {
	const { organization, user, expiresAt } = identity;

	return {
		json: {
			server: origin,
			status: 'kept',
			organization: { id: organization.id, name: organization.name },
			user,
			expiresAt,
		},
		lines: ['Nothing was changed. You are still signed in.'],
	};
}

function describePerson({
	user,
	organization,
}: {
	user: { email: string } | null;
	organization: { name: string };
}): string {
	return user ? `${user.email} in ${organization.name}` : organization.name;
}
