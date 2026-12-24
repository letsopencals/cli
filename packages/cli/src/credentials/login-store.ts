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

	/** The login that commands use. */
	async read(origin: string): Promise<SavedLogin | null> {
		return (await this.readFile(origin)) ?? (await this.readKeychain(origin));
	}

	/** Also a login in the keychain that a file hides. The one that commands use comes first. */
	async findAll(origin: string): Promise<{ logins: SavedLogin[]; problems: CliError[] }> {
		const logins: SavedLogin[] = [];
		const problems: CliError[] = [];

		for (const place of ['file', 'keychain'] as const) {
			try {
				const login = await (place === 'file' ? this.readFile(origin) : this.readKeychain(origin));
				if (login) logins.push(login);
			} catch (error) {
				if (!(error instanceof CliError)) throw error;
				problems.push(error);
			}
		}

		return { logins, problems };
	}

	/** Doesn't end what was saved before: the caller does, with what it found first. */
	async save(origin: string, token: string): Promise<LoginPlace> {
		if (await this.saveInKeychain(origin, token)) {
			await this.files.remove(origin).catch((error: unknown) => {
				throw fileError(error, `The earlier login in ${this.files.pathOf(origin)} couldn't be deleted`);
			});

			return 'keychain';
		}

		await this.files.write(origin, token).catch((error: unknown) => {
			throw fileError(error, `The login couldn't be saved in ${this.files.pathOf(origin)}`);
		});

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
		const token = await this.files.read(origin).catch((error: unknown) => {
			throw fileError(error, `The saved login in ${this.files.pathOf(origin)} couldn't be read`);
		});

		return this.savedLogin(origin, token, 'file');
	}

	private async readKeychain(origin: string): Promise<SavedLogin | null> {
		const token = await this.keychain?.read(origin).catch(() => {
			throw new CliError(
				'keychain_unavailable',
				"The system keychain couldn't be read. Unlock it and try again, or run opencals login to sign in anew.",
			);
		});

		return this.savedLogin(origin, token ?? null, 'keychain');
	}

	private savedLogin(origin: string, token: string | null, place: LoginPlace): SavedLogin | null {
		if (token === null) return null;
		if (isLoginToken(token)) return { token, place };

		throw new CliError(
			'login_damaged',
			`The login in ${this.describe(origin, place)} is damaged. Run opencals login to replace it.`,
		);
	}

	private async saveInKeychain(origin: string, token: string): Promise<boolean> {
		if (!this.keychain) return false;

		return this.keychain.write(origin, token).then(
			() => true,
			() => false,
		);
	}
}

function fileError(error: unknown, problem: string): CliError {
	if (error instanceof CliError) return error;

	const reason = error instanceof Error && 'code' in error ? ` (${String(error.code)})` : '';

	return new CliError('login_file_failed', `${problem}${reason}. Check who can use this file and its folder.`);
}
