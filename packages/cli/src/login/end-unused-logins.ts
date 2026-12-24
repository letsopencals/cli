import { ApiClient } from '../api/api-client';
import { ApiError } from '../api/api-error';
import { endOwnToken } from '../api/developer-session';
import type { Output } from '../core/output';

/** Ends logins on the server that aren't kept on this computer. When that fails the person is told, not the caller. */
export async function endUnusedLogins(tokens: readonly string[], origin: string, output: Output): Promise<void> {
	for (const token of tokens) {
		try {
			await endOwnToken(new ApiClient(origin, output, { source: 'login', token }));
		} catch (error) {
			if (error instanceof ApiError && error.status === 401) continue;

			output.message(
				"A login that is no longer used couldn't be ended on the server. Remove it under CLI access in the organization's settings.",
			);
		}
	}
}
