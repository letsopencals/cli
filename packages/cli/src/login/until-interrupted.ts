/**
 * Runs `task` with a signal that Ctrl+C aborts. The task decides where stopping is safe: ending the process between
 * getting a login and saving it would leave one behind that nobody has.
 */
export async function untilInterrupted<Result>(task: (stop: AbortSignal) => Promise<Result>): Promise<Result> {
	const controller = new AbortController();
	const stop = () => controller.abort();
	process.on('SIGINT', stop);

	try {
		return await task(controller.signal);
	} finally {
		process.off('SIGINT', stop);
	}
}
