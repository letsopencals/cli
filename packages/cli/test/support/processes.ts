import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const WAIT_MS = 10_000;

export function isRunning(id: number): boolean {
	try {
		process.kill(id, 0);

		return true;
	} catch {
		return false;
	}
}

/** The ids the fake programs wrote down. */
export function writtenIds(folder: string): number[] {
	return readdirSync(folder)
		.filter((file) => file.endsWith('.pid'))
		.map((file) => Number(readFileSync(join(folder, file), 'utf8')))
		.filter(Boolean);
}

export async function until(condition: () => boolean, what: string): Promise<void> {
	const giveUpAt = Date.now() + WAIT_MS;
	while (!condition()) {
		if (Date.now() > giveUpAt) throw new Error(`Waited too long until ${what}`);
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
}

export function endAll(folder: string): void {
	for (const id of writtenIds(folder)) if (isRunning(id)) process.kill(id, 'SIGKILL');
}
