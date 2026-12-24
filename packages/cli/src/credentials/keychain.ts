import { findSystemProgram } from '../core/system-program';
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

/** Null when the system has no program for it. Windows has none that hands a saved secret back. */
export function systemKeychain(platform: NodeJS.Platform): Keychain | null {
	if (platform === 'darwin') return new MacKeychain();
	const secretTool = platform === 'linux' && findSystemProgram('secret-tool');

	return secretTool ? new SecretServiceKeychain(secretTool) : null;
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
	constructor(private readonly program: string) {}

	async read(origin: string): Promise<string | null> {
		const result = await this.run('lookup', origin);
		const isSilentFailure = result.exitCode === 1 && !result.hasErrorText;
		if (isSilentFailure && !(await this.hasItem(origin))) return null;

		return outputOf(result);
	}

	async write(origin: string, token: string): Promise<void> {
		outputOf(await this.run('store', origin, token));
		await assertSaved(this, origin, token);
	}

	async remove(origin: string): Promise<void> {
		await this.run('clear', origin);

		if (await this.hasItem(origin)) throw new Error('The keychain did not delete the login');
	}

	/**
	 * `lookup` and `clear` end the same way, without a word, when there is no item and when the person leaves the
	 * keychain locked. `search` lists a locked item too. Its output can hold the secret, so none of it leaves here.
	 */
	private async hasItem(origin: string): Promise<boolean> {
		return outputOf(await this.run('search', origin)) !== '';
	}

	private run(
		action: 'lookup' | 'store' | 'clear' | 'search',
		origin: string,
		input?: string,
	): Promise<ProgramResult> {
		const label = action === 'store' ? ['--label', LABEL] : [];

		return runProgram(this.program, [action, ...label, 'service', SERVICE, 'server', origin], input);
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
