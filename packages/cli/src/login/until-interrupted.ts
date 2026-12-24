/** Ctrl+C, a closed terminal, and a request to end. */
const INTERRUPTS = ['SIGINT', 'SIGHUP', 'SIGTERM'] as const;

/**
 * Runs `task` with a signal that an interrupt aborts. The task decides where stopping is safe: ending the process
 * between getting a login and saving it would leave one behind that nobody has.
 */
export async function untilInterrupted<Result>(task: (stop: AbortSignal) => Promise<Result>): Promise<Result> {
	const controller = new AbortController();
	const stop = () => controller.abort();
	for (const interrupt of INTERRUPTS) process.on(interrupt, stop);

	try {
		return await task(controller.signal);
	} finally {
		for (const interrupt of INTERRUPTS) process.off(interrupt, stop);
	}
}
