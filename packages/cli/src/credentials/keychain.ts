import { runProgram, type ProgramResult } from './run-program';

/** The system's own store for secrets, reached through the program the system ships for it. */
export interface Keychain {
	/** Null when there is no login for this server. Throws when the keychain can't be used. */
	read(origin: string): Promise<string | null>;
	write(origin: string, token: string): Promise<void>;
	remove(origin: string): Promise<void>;
}

const SERVICE = 'opencals-cli';
const LABEL = 'Opencals CLI';

/** Windows has no program that hands a saved secret back, so logins there are kept in a file. */
export function systemKeychain(platform: NodeJS.Platform): Keychain | null {
	if (platform === 'darwin') return new MacKeychain();
	if (platform === 'linux') return new SecretServiceKeychain();

	return null;
}

class MacKeychain implements Keychain {
	private static readonly PROGRAM = '/usr/bin/security';
	private static readonly NOT_FOUND = 44;

	async read(origin: string): Promise<string | null> {
		const result = await runProgram(MacKeychain.PROGRAM, [
			'find-generic-password',
			'-s',
			SERVICE,
			'-a',
			origin,
			'-w',
		]);
		if (result.exitCode === MacKeychain.NOT_FOUND) return null;

		return outputOf(result);
	}

	/** `security -i` reads its command from stdin; as an argument the token would be visible to other users. */
	async write(origin: string, token: string): Promise<void> {
		const command = `add-generic-password -U -s "${SERVICE}" -a "${origin}" -l "${LABEL}" -w "${token}"\n`;

		outputOf(await runProgram(MacKeychain.PROGRAM, ['-i'], command));
		await assertSaved(this, origin, token);
	}

	async remove(origin: string): Promise<void> {
		const result = await runProgram(MacKeychain.PROGRAM, ['delete-generic-password', '-s', SERVICE, '-a', origin]);

		if (result.exitCode !== MacKeychain.NOT_FOUND) outputOf(result);
	}
}

/** GNOME Keyring, KWallet and others, through libsecret's `secret-tool`. */
class SecretServiceKeychain implements Keychain {
	/** Fixed places rather than PATH, which can point into the current project. */
	private static readonly PROGRAMS = [
		'/usr/bin/secret-tool',
		'/usr/local/bin/secret-tool',
		'/run/current-system/sw/bin/secret-tool',
	];

	async read(origin: string): Promise<string | null> {
		const result = await this.run(['lookup', ...SecretServiceKeychain.attributes(origin)]);
		// "Not found" and "failed" share an exit code; only a failure is explained.
		if (!result || (result.exitCode === 1 && !result.hasErrorText)) return null;

		return outputOf(result);
	}

	async write(origin: string, token: string): Promise<void> {
		const result = await this.run(['store', '--label', LABEL, ...SecretServiceKeychain.attributes(origin)], token);
		if (!result) throw new Error('secret-tool is not installed');

		outputOf(result);
		await assertSaved(this, origin, token);
	}

	async remove(origin: string): Promise<void> {
		const result = await this.run(['clear', ...SecretServiceKeychain.attributes(origin)]);

		if (result?.hasErrorText) outputOf(result);
	}

	private static attributes(origin: string): string[] {
		return ['service', SERVICE, 'server', origin];
	}

	/** Null when secret-tool isn't installed. */
	private async run(args: readonly string[], input?: string): Promise<ProgramResult | null> {
		for (const program of SecretServiceKeychain.PROGRAMS) {
			try {
				return await runProgram(program, args, input);
			} catch (error) {
				if (!isMissingProgram(error)) throw error;
			}
		}

		return null;
	}
}

function outputOf({ exitCode, stdout }: ProgramResult): string {
	if (exitCode !== 0) throw new Error(`The keychain program ended with ${exitCode ?? 'a signal'}`);

	return stdout.trim();
}

/** Both programs can report success without having saved anything. */
async function assertSaved(keychain: Keychain, origin: string, token: string): Promise<void> {
	if ((await keychain.read(origin)) !== token) throw new Error('The keychain did not keep the login');
}

function isMissingProgram(error: unknown): boolean {
	return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}
