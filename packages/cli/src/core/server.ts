import { UsageError } from './cli-error';

export interface Server {
	/** For example `https://api.opencals.com`. Logins are saved under it. */
	origin: string;
	chosenBy: 'default' | 'option' | 'environment';
}

const PRODUCTION = { server: 'https://api.opencals.com', dashboard: 'https://app.opencals.com' };
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1']);
/** URL allows quotes and other symbols in a host. No real address has them, and the origin goes to other programs. */
const PLAIN_HOST = /^(?:[a-z0-9_.-]+|\[[0-9a-f:.]+\])$/;

/**
 * The Opencals server to talk to: `--server`, then OPENCALS_SERVER, then production. Never a file in the current
 * folder: a cloned project could otherwise have a saved login sent to somebody else's server.
 */
export function chooseServer(option: string | undefined, environment: NodeJS.ProcessEnv): Server {
	if (option !== undefined) {
		return { origin: parseOrigin(option, '--server'), chosenBy: 'option' };
	}
	if (environment.OPENCALS_SERVER) {
		return { origin: parseOrigin(environment.OPENCALS_SERVER, 'OPENCALS_SERVER'), chosenBy: 'environment' };
	}

	return { origin: PRODUCTION.server, chosenBy: 'default' };
}

/**
 * The dashboard that approves logins for a server. Only production's is built in. Another server's comes from the same
 * place as the server, so that one server is never paired with another one's dashboard by accident.
 */
export function chooseDashboard(server: Server, option: string | undefined, environment: NodeJS.ProcessEnv): string {
	const given = readGivenDashboard(server, option, environment);

	if (server.origin === PRODUCTION.server) {
		if (given && given !== PRODUCTION.dashboard) {
			throw new UsageError(
				'A dashboard address was given without a server. Set the server too, with --server or OPENCALS_SERVER.',
			);
		}

		return PRODUCTION.dashboard;
	}
	if (!given) {
		throw new UsageError(
			`Signing in to ${server.origin} also needs the address of its dashboard. Add --dashboard <address>${
				server.chosenBy === 'environment' ? ', or set OPENCALS_DASHBOARD' : ''
			}.`,
		);
	}

	return given;
}

function readGivenDashboard(
	server: Server,
	option: string | undefined,
	environment: NodeJS.ProcessEnv,
): string | undefined {
	if (option !== undefined) return parseOrigin(option, '--dashboard');
	if (server.chosenBy === 'option' || !environment.OPENCALS_DASHBOARD) return undefined;

	return parseOrigin(environment.OPENCALS_DASHBOARD, 'OPENCALS_DASHBOARD');
}

/** The value itself stays out of the messages: an address can hold a password. */
function parseOrigin(value: string, givenAs: string): string {
	const url = URL.canParse(value) ? new URL(value) : undefined;

	if (!url || !isPlainOrigin(url)) {
		throw new UsageError(`${givenAs} must be an address without a path, like https://api.example.com.`);
	}
	if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname))) {
		throw new UsageError(`${givenAs} must start with https://. Only localhost and 127.0.0.1 can use http://.`);
	}

	return url.origin;
}

function isPlainOrigin(url: URL): boolean {
	const hasExtras = url.username || url.password || url.pathname !== '/' || url.search || url.hash;

	return !hasExtras && PLAIN_HOST.test(url.hostname);
}
