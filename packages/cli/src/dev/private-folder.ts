import { lstat, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { CliError } from '../core/cli-error';

const OWNER_ONLY = 0o700;
const WRITABLE_BY_OTHERS = 0o022;

/**
 * Where the CLI keeps what it can download again. Apart from the logins, so that a cleaned cache takes no login along
 * and a backup of the settings holds no program.
 */
export function cacheFolder(platform: NodeJS.Platform, environment: NodeJS.ProcessEnv): string {
	if (platform === 'win32') {
		const local = absolute(environment.LOCALAPPDATA) ?? join(homedir(), 'AppData', 'Local');

		return join(local, 'opencals-cli', 'cache');
	}

	return join(absolute(environment.XDG_CACHE_HOME) ?? join(homedir(), '.cache'), 'opencals-cli');
}

/** A relative folder would be inside whatever project the CLI is run from. */
function absolute(folder: string | undefined): string | undefined {
	return folder && isAbsolute(folder) ? folder : undefined;
}

/** Makes the folder when it is missing, and refuses one where somebody else could change what the CLI trusts. */
export async function openPrivateFolder(folder: string): Promise<void> {
	await mkdir(folder, { recursive: true, mode: OWNER_ONLY });
	const stats = await lstat(folder);

	const isOwn = !process.getuid || stats.uid === process.getuid();
	// Windows has no such modes. There the folder is inside the person's profile, which others can't open.
	const canOthersWrite = process.platform !== 'win32' && (stats.mode & WRITABLE_BY_OTHERS) !== 0;
	if (stats.isDirectory() && isOwn && !canOthersWrite) return;

	throw new CliError(
		'folder_not_private',
		`${folder} isn't used, because it is a link or other people can change files in it. Make sure it is a folder of yours that only you can write to (chmod go-w), then try again.`,
	);
}
