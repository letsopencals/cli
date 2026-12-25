import { StoppedError } from '../core/cli-error';
import type { Output } from '../core/output';
import type { LoginPlace, LoginStore, SavedLogin } from '../credentials/login-store';
import { endUnusedLogins } from './end-unused-logins';

interface Keeping {
	token: string;
	/** What was saved before, for the new login to replace. */
	earlier: readonly SavedLogin[];
	logins: LoginStore;
	origin: string;
	output: Output;
	stop: AbortSignal;
}

/**
 * Saves a new login and ends the ones it replaces. When that fails or is interrupted, the new one is ended instead. No
 * login may stay valid on the server without being saved where the next command finds it.
 */
export async function keepLogin(keeping: Keeping): Promise<LoginPlace> {
	const { token, earlier, logins, origin, output, stop } = keeping;

	try {
		const place = await logins.save(origin, token);
		if (stop.aborted) throw new Error('interrupted');
		await endUnusedLogins(tokensOf(earlier), origin, output);

		return place;
	} catch (error) {
		await undo(keeping);

		// An interrupt also ends the keychain program, so it can look like a failure to save.
		throw stop.aborted ? new StoppedError('sign_in_stopped', 'Sign-in stopped. The new login was not kept.') : error;
	}
}

async function undo({ token, earlier, logins, origin, output }: Keeping): Promise<void> {
	await endUnusedLogins([token], origin, output);

	const { logins: left } = await logins.findAll(origin);
	for (const login of left) {
		if (login.token === token) await logins.remove(origin, login.place).catch(() => undefined);
	}

	const stillSaved = new Set(tokensOf(left));
	const lost = tokensOf(earlier).filter((earlierToken) => !stillSaved.has(earlierToken));
	if (lost.length === 0) return;

	await endUnusedLogins(lost, origin, output);
	output.warn('The earlier login was ended too. Run opencals login to sign in again.');
}

function tokensOf(logins: readonly SavedLogin[]): string[] {
	return logins.map(({ token }) => token);
}
