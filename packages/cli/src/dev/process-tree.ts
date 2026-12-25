import { spawnSync, type SpawnOptions } from 'node:child_process';
import { join } from 'node:path';

const TASKKILL_TIMEOUT_MS = 5_000;

/** A program with everything it started. `npm run dev` alone is three processes deep. */
export interface ProcessTree {
	askToEnd(): void;
	endNow(): void;
	isGone(): boolean;
}

/**
 * How to start a program so that its whole tree can be ended. On macOS and Linux it leads a process group of its own.
 * Ctrl+C in the terminal then reaches the CLI alone, which passes it on, and nothing in the group is missed when the
 * program itself has already ended.
 */
export function treeOptions(platform: NodeJS.Platform): SpawnOptions {
	return platform === 'win32' ? { windowsHide: true } : { detached: true };
}

/** `hasEnded` tells whether the program at the top has. */
export function processTree(platform: NodeJS.Platform, id: number, hasEnded: () => boolean): ProcessTree {
	return platform === 'win32' ? new WindowsTree(id, hasEnded) : new ProcessGroup(id);
}

class ProcessGroup implements ProcessTree {
	private isEmpty = false;

	constructor(private readonly id: number) {}

	askToEnd(): void {
		this.signal('SIGTERM');
	}

	endNow(): void {
		this.signal('SIGKILL');
	}

	isGone(): boolean {
		this.signal(0);

		return this.isEmpty;
	}

	/** An empty group is never signalled again, because the system can give its number to other programs. */
	private signal(signal: NodeJS.Signals | 0): void {
		if (this.isEmpty) return;

		try {
			process.kill(-this.id, signal);
		} catch (error) {
			// Anything else, such as a program of another user in the group, means that something is still there.
			this.isEmpty = error instanceof Error && 'code' in error && error.code === 'ESRCH';
		}
	}
}

/**
 * Windows has no signal that asks a console program to end, so both ways end it by force. `taskkill` finds the tree
 * through the program at the top, which therefore must still run.
 */
class WindowsTree implements ProcessTree {
	constructor(
		private readonly id: number,
		readonly isGone: () => boolean,
	) {}

	askToEnd(): void {
		this.endNow();
	}

	endNow(): void {
		if (this.isGone()) return;

		// A full path: the current folder, which Windows looks in first, is somebody's project.
		const program = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
		spawnSync(program, ['/PID', String(this.id), '/T', '/F'], {
			stdio: 'ignore',
			windowsHide: true,
			timeout: TASKKILL_TIMEOUT_MS,
		});
	}
}
