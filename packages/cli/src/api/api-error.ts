import { CliError } from '../core/cli-error';
import { CLI_VERSION } from '../core/version';
import type { CredentialSource } from '../credentials/credential';
import type { UnknownRecord } from './response-reader';

/** A request Opencals refused. `status` is the HTTP status. */
export class ApiError extends CliError {
	override readonly name = 'ApiError';

	constructor(
		readonly status: number,
		code: string,
		message: string,
		/** The whole answer, for what a code comes with. */
		readonly body: UnknownRecord = {},
	) {
		super(code, message);
	}
}

/**
 * Whether Opencals said no, so nothing was changed. After any other failure, such as a lost connection, a change may
 * have been made all the same.
 */
export function isRefusal(error: unknown): error is ApiError {
	return error instanceof ApiError && error.status >= 300 && error.status < 500;
}

export interface Refusal {
	status: number;
	/** The server's own code and message, when it sent them. */
	code: string | undefined;
	message: string | undefined;
	retryAfterSeconds: number | undefined;
	body: UnknownRecord;
}

export function toApiError(refusal: Refusal, origin: string, usedCredential: CredentialSource | undefined): ApiError {
	const code = refusal.code ?? `http_${refusal.status}`;

	return new ApiError(refusal.status, code, describe(refusal, origin, usedCredential), refusal.body);
}

function describe(refusal: Refusal, origin: string, usedCredential: CredentialSource | undefined): string {
	const { status, code, retryAfterSeconds } = refusal;
	const reason = refusal.message ? `: ${refusal.message}` : '.';

	if (status >= 300 && status < 400) {
		return `${origin} answered with a redirect, and the CLI doesn't follow redirects. Check the server address.`;
	}
	if (status === 401 && usedCredential === 'environment') {
		return "The token in OPENCALS_DEPLOY_TOKEN was refused. It has expired or was removed. Create a new deploy token on the app's page in the dashboard.";
	}
	if (status === 401 && usedCredential === 'login') {
		return `Your login to ${origin} has ended. Run opencals login to sign in again.`;
	}
	if (status === 403) return `You aren't allowed to do this${reason}`;
	if (code === 'ORGANIZATION_SUSPENDED') return 'The organization is suspended, so nothing in it can be changed.';
	if (status === 409) return `Opencals couldn't do this${reason}`;
	if (status === 426) {
		return `This version of the CLI (${CLI_VERSION}) is too old for ${origin}. Update it with: npm install -g @opencals/cli@latest`;
	}
	if (status === 429) {
		return `Too many requests. ${retryAfterSeconds ? `Wait ${seconds(retryAfterSeconds)}` : 'Wait a minute'} and try again.`;
	}
	if (status >= 500) return `${origin} has a problem right now (${status}). Try again in a few minutes.`;

	return `${origin} refused the request (${status})${reason}`;
}

export function seconds(count: number): string {
	return count === 1 ? '1 second' : `${count} seconds`;
}
