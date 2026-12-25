const SIGNALS = ['SIGINT', 'SIGHUP', 'SIGTERM'] as const;

/** What puts the terminal back as it was, the newest last. */
const restores = new Set<() => void>();

/**
 * Runs `restore` when the CLI ends, also by a signal, until it is told not to. One listener serves all of them, so that
 * another one on a signal is always a command with its own way to stop.
 */
export function beforeEnding(restore: () => void): () => void {
	if (restores.size === 0) {
		process.on('exit', restoreAll);
		for (const signal of SIGNALS) process.on(signal, end);
	}
	restores.add(restore);

	return () => {
		if (!restores.delete(restore) || restores.size > 0) return;

		process.off('exit', restoreAll);
		for (const signal of SIGNALS) process.off(signal, end);
	};
}

function restoreAll(): void {
	for (const restore of [...restores].reverse()) restore();
}

/** Ends the CLI as the signal would have, unless a command stops in its own way. */
function end(signal: NodeJS.Signals): void {
	if (process.listenerCount(signal) > 1) return;

	restoreAll();
	for (const each of SIGNALS) process.off(each, end);
	process.kill(process.pid, signal);
}
