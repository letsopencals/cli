import { randomBytes } from 'node:crypto';
import { constants, type Stats } from 'node:fs';
import { chmod, lstat, mkdir, open, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { optionalText, requireRecord, type UnknownRecord } from '../api/response-reader';
import { CliError } from '../core/cli-error';

const OWNER_ONLY_FILE = 0o600;
const OWNER_ONLY_FOLDER = 0o700;
const ACCESS_FOR_OTHERS = 0o077;

/** Windows has no such modes. There the folder is inside the user's profile, which other users can't open. */
const hasFileModes = process.platform !== 'win32';

/** Logins in files that only their owner can read, one for each server. */
export class LoginFiles {
	constructor(private readonly folder: string) {}

	pathOf(origin: string): string {
		return join(this.folder, `${encodeURIComponent(origin)}.json`);
	}

	async read(origin: string): Promise<string | null> {
		const path = this.pathOf(origin);
		if (!(await this.statFile(path))) return null;

		const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
		try {
			assertPrivate(await file.stat(), path);

			return readToken(await file.readFile('utf8'), path);
		} finally {
			await file.close();
		}
	}

	/** Written beside the old file and moved over it, so that there is never half a login. */
	async write(origin: string, token: string): Promise<void> {
		const path = this.pathOf(origin);
		await this.prepareFolder();
		await this.statFile(path);

		const temporaryPath = `${path}.${randomBytes(6).toString('hex')}.tmp`;
		try {
			const file = await open(temporaryPath, 'wx', OWNER_ONLY_FILE);
			try {
				await file.writeFile(`${JSON.stringify({ server: origin, token }, null, 2)}\n`);
				await file.sync();
			} finally {
				await file.close();
			}
			await rename(temporaryPath, path);
		} catch (error) {
			await rm(temporaryPath, { force: true });
			throw error;
		}
	}

	async remove(origin: string): Promise<void> {
		await rm(this.pathOf(origin), { force: true });
	}

	private async prepareFolder(): Promise<void> {
		await mkdir(this.folder, { recursive: true, mode: OWNER_ONLY_FOLDER });
		const stats = await lstat(this.folder);

		if (stats.isSymbolicLink()) throw linkRefused(this.folder);
		if (hasFileModes && stats.mode & ACCESS_FOR_OTHERS) await chmod(this.folder, OWNER_ONLY_FOLDER);
	}

	/** Null when there is no file. A link is refused: it could point the CLI at a file somebody else can read. */
	private async statFile(path: string): Promise<Stats | null> {
		for (const place of [this.folder, path]) {
			const stats = await lstat(place).catch(ignoreMissing);
			if (!stats) return null;
			if (stats.isSymbolicLink()) throw linkRefused(place);
		}

		return lstat(path);
	}
}

export function loginFolder(platform: NodeJS.Platform, environment: NodeJS.ProcessEnv): string {
	if (platform === 'win32') {
		return join(absolute(environment.LOCALAPPDATA) ?? join(homedir(), 'AppData', 'Local'), 'opencals');
	}

	return join(absolute(environment.XDG_CONFIG_HOME) ?? join(homedir(), '.config'), 'opencals');
}

/** A relative folder would be inside whatever project the CLI is run from. */
function absolute(folder: string | undefined): string | undefined {
	return folder && isAbsolute(folder) ? folder : undefined;
}

function assertPrivate(stats: Stats, path: string): void {
	const isOwn = !process.getuid || stats.uid === process.getuid();

	if (!stats.isFile() || !isOwn || (hasFileModes && stats.mode & ACCESS_FOR_OTHERS)) {
		throw new CliError(
			'login_file_not_private',
			`${path} can be read by other people, so the login in it isn't used. Run opencals login to replace it, and remove the old one under CLI access in the organization's settings.`,
		);
	}
}

function readToken(text: string, path: string): string {
	const token = optionalText(requireLogin(text, path).token);
	if (!token) throw damaged(path);

	return token;
}

function requireLogin(text: string, path: string): UnknownRecord {
	try {
		return requireRecord(JSON.parse(text));
	} catch {
		throw damaged(path);
	}
}

function damaged(path: string): CliError {
	return new CliError('login_damaged', `${path} is damaged. Run opencals login to replace it.`);
}

function linkRefused(path: string): CliError {
	return new CliError(
		'login_file_is_link',
		`${path} is a symbolic link. Logins aren't read from or saved through links. Remove it, then run opencals login.`,
	);
}

function ignoreMissing(error: unknown): null {
	if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;

	throw error;
}
