import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { CliError, ExitCode, UsageError } from '../core/cli-error';
import type { CommandOption } from '../core/command';
import { replaceFile } from '../core/replace-file';

const CONFIG_NAME = /^[a-z0-9-]+$/;
/** Far more than a full configuration with comments. */
const LARGEST_FILE = 256 * 1024;

/** The `--config` option of every command that works on a configuration file. */
export const CONFIG_OPTION: CommandOption = {
	type: 'string',
	valueName: 'name',
	summary: 'Use opencals.app.<name>.toml instead of opencals.app.toml',
};

export function configFileName(config: string | undefined): string {
	if (config === undefined) return 'opencals.app.toml';
	if (!CONFIG_NAME.test(config)) {
		throw new UsageError('--config must be a name of a-z, 0-9 and hyphens: "test" stands for opencals.app.test.toml.');
	}

	return `opencals.app.${config}.toml`;
}

/** `opencals app <words>` for the same file, to tell the person what to run. */
export function appCommand(words: string, fileName: string): string {
	const [, config] = /^opencals\.app\.(.+)\.toml$/.exec(fileName) ?? [];

	return `opencals app ${words}${config ? ` --config ${config}` : ''}`;
}

/** Only this folder's file counts: one from a parent folder could belong to another app. */
export async function readConfigText(fileName: string): Promise<string> {
	const text = await findConfigText(fileName);
	if (text !== null) return text;

	throw new CliError(
		'config_not_found',
		`There is no ${fileName} in this folder. Go to your app's folder, or run ${appCommand('link', fileName)} to link this one to an app.`,
	);
}

/** Null when there is no file. A link is followed. */
export async function findConfigText(fileName: string): Promise<string | null> {
	const path = join(process.cwd(), fileName);

	// Looked at before it is opened: opening a pipe would wait forever.
	const stats = await stat(path).catch((error: NodeJS.ErrnoException) => {
		if (error.code === 'ENOENT') return null;
		throw unreadable(fileName, `can't be read (${error.code})`);
	});
	if (!stats) return null;
	if (!stats.isFile()) throw unreadable(fileName, "isn't a file");
	if (stats.size > LARGEST_FILE) throw unreadable(fileName, `is larger than ${LARGEST_FILE / 1024} KB`);

	return decode(await readBytes(path, fileName), fileName);
}

export async function writeConfigText(folder: string, fileName: string, text: string): Promise<void> {
	await replaceFile(join(folder, fileName), text);
}

async function readBytes(path: string, fileName: string): Promise<Buffer> {
	try {
		return await readFile(path);
	} catch (error) {
		throw unreadable(fileName, `can't be read (${(error as NodeJS.ErrnoException).code})`);
	}
}

function decode(bytes: Buffer, fileName: string): string {
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		throw unreadable(fileName, "isn't UTF-8 text");
	}
}

function unreadable(fileName: string, reason: string): CliError {
	return new CliError('invalid_config', `${fileName} ${reason}.`, ExitCode.WrongUsage);
}
