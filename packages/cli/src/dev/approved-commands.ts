import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openPrivateFolder } from './private-folder';

export interface ProjectCommand {
	/** The project's full path. */
	folder: string;
	command: string;
}

/**
 * The commands the person agreed to run, each for one project folder. They are kept outside the project, which could
 * otherwise bring its own agreement along. Each has a file of its own, so two CLIs can save at the same time.
 */
export class ApprovedCommands {
	constructor(private readonly store: string) {}

	async has(approved: ProjectCommand): Promise<boolean> {
		await openPrivateFolder(this.store);
		const saved = await readFile(this.pathOf(approved), 'utf8').catch(() => undefined);

		return saved === serialize(approved);
	}

	async add(approved: ProjectCommand): Promise<void> {
		await openPrivateFolder(this.store);
		await writeFile(this.pathOf(approved), serialize(approved), { mode: 0o600 });
	}

	private pathOf(approved: ProjectCommand): string {
		return join(this.store, `${createHash('sha256').update(serialize(approved)).digest('hex')}.json`);
	}
}

function serialize({ folder, command }: ProjectCommand): string {
	return `${JSON.stringify({ folder, command }, null, 2)}\n`;
}
