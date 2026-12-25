import { mkdir, readdir, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { appCommand } from '../app-config/config-store';
import { CliError } from '../core/cli-error';

/** A new project's folder. It remembers what it wrote, so that undoing never touches anything else. */
export class ProjectFolder {
	private readonly files: string[] = [];
	/** Parents before what is in them. */
	private readonly folders: string[] = [];

	constructor(readonly path: string) {}

	/** `configFile` is the one the project will have. */
	async assertNewOrEmpty(configFile: string): Promise<void> {
		const entries = await readdir(this.path).catch((error: NodeJS.ErrnoException) => {
			if (error.code === 'ENOENT') return [];

			throw new CliError(
				'folder_not_usable',
				error.code === 'ENOTDIR' ? `${this.path} isn't a folder.` : `${this.path} can't be read (${error.code}).`,
			);
		});

		if (entries.length > 0) {
			throw new CliError(
				'folder_not_empty',
				`${this.path} isn't empty. Name a new folder: ${appCommand('init <dir>', configFile)}. To link an existing project to an app, run ${appCommand('link', configFile)} in it.`,
			);
		}
	}

	/** Never replaces a file. The umask limits `mode`. */
	async write(name: string, content: string | Uint8Array, mode?: number): Promise<void> {
		const path = join(this.path, name);
		await this.makeFolder(dirname(path));
		await writeFile(path, content, { flag: 'wx', mode });
		this.files.push(path);
	}

	/** Deletes what was written. Folders that hold something else by now stay. */
	async undo(): Promise<void> {
		for (const file of this.files) await rm(file, { force: true });
		for (const folder of this.folders.toReversed()) await rmdir(folder).catch(() => undefined);
	}

	private async makeFolder(path: string): Promise<void> {
		const highestNew = await mkdir(path, { recursive: true });
		if (!highestNew) return;

		const made = [path];
		while (made[0] && made[0] !== highestNew) made.unshift(dirname(made[0]));
		this.folders.push(...made);
	}
}
