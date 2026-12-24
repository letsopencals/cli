import { CliError } from '../core/cli-error';
import { isLoginToken } from './credential';
import type { Keychain } from './keychain';
import type { LoginFiles } from './login-file';

export type LoginPlace = 'keychain' | 'file';

export interface SavedLogin {
	token: string;
	place: LoginPlace;
}

/**
 * Saved logins, one for each server: in the system keychain when it works, else in a file. A file is only there when
 * the keychain didn't work, and is then the newer of the two, so it is read first.
 */
export class LoginStore {
	constructor(
		private readonly keychain: Keychain | null,
		private readonly files: LoginFiles,
	) {}

	async read(origin: string): Promise<SavedLogin | null> {
		const login = (await this.readFile(origin)) ?? (await this.readKeychain(origin));
		if (login && !isLoginToken(login.token)) {
			throw new CliError(
				'login_damaged',
				`The saved login for ${origin} is damaged. Run opencals login to replace it.`,
			);
		}

		return login;
	}

	async save(origin: string, token: string): Promise<LoginPlace> {
		if (await this.saveInKeychain(origin, token)) {
			await this.files.remove(origin);

			return 'keychain';
		}

		await this.saveInFile(origin, token);
		// An older login may still be there. The file is read first, so failing to remove it does no harm.
		await this.keychain?.remove(origin).catch(() => undefined);

		return 'file';
	}

	async remove(origin: string, place: LoginPlace): Promise<void> {
		await (place === 'file' ? this.files.remove(origin) : this.keychain?.remove(origin));
	}

	/** For the person: where a login in this place is kept. */
	describe(origin: string, place: LoginPlace): string {
		return place === 'keychain' ? 'the system keychain' : this.files.pathOf(origin);
	}

	private async readFile(origin: string): Promise<SavedLogin | null> {
		try {
			const token = await this.files.read(origin);

			return token === null ? null : { token, place: 'file' };
		} catch (error) {
			throw fileError(error, `The saved login in ${this.files.pathOf(origin)} couldn't be read`);
		}
	}

	private async saveInFile(origin: string, token: string): Promise<void> {
		try {
			await this.files.write(origin, token);
		} catch (error) {
			throw fileError(error, `The login couldn't be saved in ${this.files.pathOf(origin)}`);
		}
	}

	private async readKeychain(origin: string): Promise<SavedLogin | null> {
		try {
			const token = (await this.keychain?.read(origin)) ?? null;

			return token === null ? null : { token, place: 'keychain' };
		} catch {
			throw new CliError(
				'keychain_unavailable',
				"The system keychain couldn't be read. If you are signed in, unlock it and try again. If not, run opencals login.",
			);
		}
	}

	private async saveInKeychain(origin: string, token: string): Promise<boolean> {
		if (!this.keychain) return false;

		try {
			await this.keychain.write(origin, token);

			return true;
		} catch {
			return false;
		}
	}
}

function fileError(error: unknown, problem: string): CliError {
	if (error instanceof CliError) return error;

	const reason = error instanceof Error && 'code' in error ? ` (${String(error.code)})` : '';

	return new CliError('login_file_failed', `${problem}${reason}. Check who can use this file and its folder.`);
}
