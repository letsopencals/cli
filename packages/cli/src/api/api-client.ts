import { setTimeout as wait } from 'node:timers/promises';
import { CliError } from '../core/cli-error';
import type { Output } from '../core/output';
import { CLI_VERSION } from '../core/version';
import type { Credential } from '../credentials/credential';
import { seconds, toApiError, type ApiError, type Refusal } from './api-error';
import { isRecord, optionalText } from './response-reader';

const REQUEST_TIMEOUT_MS = 30_000;
/** The server counts requests per minute, so a longer wait isn't about this. */
const LONGEST_WAIT_SECONDS = 60;

interface ApiRequest {
	method: 'GET' | 'POST' | 'PUT' | 'DELETE';
	path: `/${string}`;
	body?: object;
}

interface ApiAnswer {
	status: number;
	headers: Headers;
	body: unknown;
}

/** Requests to one Opencals server, as one credential or as nobody. */
export class ApiClient {
	constructor(
		readonly origin: string,
		private readonly output: Output,
		private readonly credential?: Pick<Credential, 'source' | 'token'>,
	) {}

	/** Returns the answer's body. A read that comes too soon after others waits and is sent once more. */
	async send(request: ApiRequest): Promise<unknown> {
		const answer = await this.fetchAnswer(request);
		if (isSuccess(answer)) return answer.body;

		const refusal = readRefusal(answer);
		if (request.method !== 'GET' || refusal.status !== 429 || !isShortWait(refusal.retryAfterSeconds)) {
			throw this.errorOf(refusal);
		}

		this.output.message(`Too many requests. Trying again in ${seconds(refusal.retryAfterSeconds)}.`);
		await wait(refusal.retryAfterSeconds * 1000);

		const secondAnswer = await this.fetchAnswer(request);
		if (isSuccess(secondAnswer)) return secondAnswer.body;

		throw this.errorOf(readRefusal(secondAnswer));
	}

	private errorOf(refusal: Refusal): ApiError {
		return toApiError(refusal, this.origin, this.credential?.source);
	}

	private async fetchAnswer({ method, path, body }: ApiRequest): Promise<ApiAnswer> {
		try {
			const response = await fetch(this.origin + path, {
				method,
				headers: {
					accept: 'application/json',
					'user-agent': `opencals-cli/${CLI_VERSION}`,
					'x-opencals-cli-version': CLI_VERSION,
					...(this.credential && { authorization: `Bearer ${this.credential.token}` }),
					...(body && { 'content-type': 'application/json' }),
				},
				body: body && JSON.stringify(body),
				// A redirect would take the credential or the sign-in code to an address nobody chose.
				redirect: 'manual',
				signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
			});

			return { status: response.status, headers: response.headers, body: parseJson(await response.text()) };
		} catch (error) {
			throw describeNetworkError(error, this.origin);
		}
	}
}

function isSuccess({ status }: ApiAnswer): boolean {
	return status >= 200 && status < 300;
}

function isShortWait(retryAfterSeconds: number | undefined): retryAfterSeconds is number {
	return retryAfterSeconds !== undefined && retryAfterSeconds <= LONGEST_WAIT_SECONDS;
}

function readRefusal({ status, headers, body }: ApiAnswer): Refusal {
	const details = isRecord(body) ? body : {};
	const retryAfter = headers.get('retry-after') ?? '';

	return {
		status,
		code: optionalText(details.code),
		message: optionalText(details.message),
		retryAfterSeconds: /^\d{1,6}$/.test(retryAfter) ? Math.max(1, Number(retryAfter)) : undefined,
		body: details,
	};
}

function parseJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

function describeNetworkError(error: unknown, origin: string): CliError {
	if (error instanceof Error && error.name === 'TimeoutError') {
		return new CliError('timeout', `${origin} didn't answer in ${REQUEST_TIMEOUT_MS / 1000} seconds. Try again.`);
	}

	const reason = networkErrorCode(error);

	return new CliError(
		'no_connection',
		`Can't reach ${origin}${reason ? ` (${reason})` : ''}. Check your internet connection and try again.`,
	);
}

/** `fetch` hides the reason, such as ENOTFOUND or CERT_HAS_EXPIRED, in the cause. */
function networkErrorCode(error: unknown): string | undefined {
	const cause = error instanceof Error ? error.cause : undefined;

	return isRecord(cause) ? optionalText(cause.code) : undefined;
}
