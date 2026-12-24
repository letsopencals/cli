import { CliError } from '../core/cli-error';
import type { CommandContext } from '../core/command';
import type { LoginPlace, LoginStore } from './login-store';

export type CredentialSource = 'environment' | 'login';

export type Credential =
	{ source: 'environment'; token: string } | { source: 'login'; token: string; place: LoginPlace };

const LOGIN_TOKEN = /^odc_[A-Za-z0-9_-]{43}$/;
const DEPLOY_TOKEN = /^odt_[A-Za-z0-9_-]{43}$/;

export function isLoginToken(value: string): boolean {
	return LOGIN_TOKEN.test(value);
}

/** The token a command runs with: OPENCALS_DEPLOY_TOKEN when it is set, else the saved login for this server. */
export async function requireCredential(
	{ server, environment }: Pick<CommandContext, 'server' | 'environment'>,
	logins: LoginStore,
): Promise<Credential> {
	const deployToken = readDeployToken(environment);
	if (deployToken) return { source: 'environment', token: deployToken };

	const login = await logins.read(server.origin);
	if (!login) {
		throw new CliError(
			'not_signed_in',
			`You aren't signed in to ${server.origin}. Run opencals login, or set OPENCALS_DEPLOY_TOKEN in CI.`,
		);
	}

	return { source: 'login', ...login };
}

export function hasDeployToken(environment: NodeJS.ProcessEnv): boolean {
	return Boolean(environment.OPENCALS_DEPLOY_TOKEN?.trim());
}

function readDeployToken(environment: NodeJS.ProcessEnv): string | undefined {
	const token = environment.OPENCALS_DEPLOY_TOKEN?.trim();
	if (token && !DEPLOY_TOKEN.test(token)) {
		throw new CliError(
			'invalid_deploy_token',
			'OPENCALS_DEPLOY_TOKEN doesn\'t hold a deploy token. A deploy token starts with "odt_". Copy it again, or create a new one on the app\'s page in the dashboard.',
		);
	}

	return token || undefined;
}
