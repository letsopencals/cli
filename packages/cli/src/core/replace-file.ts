import { randomBytes } from 'node:crypto';
import { open, rename, rm } from 'node:fs/promises';

const READABLE_BY_ALL = 0o666;

/** Written beside the old file and moved over it, so that there is never half a file. The umask limits `mode`. */
export async function replaceFile(path: string, text: string, mode: number = READABLE_BY_ALL): Promise<void> {
	const temporaryPath = `${path}.${randomBytes(6).toString('hex')}.tmp`;

	try {
		const file = await open(temporaryPath, 'wx', mode);
		try {
			await file.writeFile(text);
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
