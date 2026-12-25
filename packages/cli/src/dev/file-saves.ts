import { stat } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';

const LOOK_EVERY_MS = 250;
const MISSING = 'missing';

/**
 * Notices when a file is saved. It looks at the path again and again instead of asking the system for events: those
 * stop when an editor replaces the file, and network drives and containers don't send them.
 */
export class FileSaves {
	private constructor(
		private readonly path: string,
		private reported: string,
	) {}

	/** Call this before reading the file for the first time. Later saves are then never missed. */
	static async since(path: string): Promise<FileSaves> {
		return new FileSaves(path, await fingerprint(path));
	}

	/**
	 * One turn for each save, once the file has stopped changing. Saves during a turn give one more turn. A file that
	 * is gone gives none until it is back. Ends when `stop` is aborted.
	 */
	async *until(stop: AbortSignal): AsyncGenerator<void> {
		let previous = this.reported;

		while (await isStillRunningAfterWait(stop)) {
			const current = await fingerprint(this.path);
			const isSettled = current === previous;
			previous = current;

			if (isSettled && current !== MISSING && current !== this.reported) {
				this.reported = current;
				yield;
			}
		}
	}
}

async function isStillRunningAfterWait(stop: AbortSignal): Promise<boolean> {
	await wait(LOOK_EVERY_MS, undefined, { signal: stop }).catch(() => undefined);

	return !stop.aborted;
}

/** Any error counts as missing: on Windows a file can't be opened while an editor replaces it. */
async function fingerprint(path: string): Promise<string> {
	const stats = await stat(path, { bigint: true }).catch(() => undefined);

	return stats ? `${stats.ino} ${stats.size} ${stats.mtimeNs}` : MISSING;
}
