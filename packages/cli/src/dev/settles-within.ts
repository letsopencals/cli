/** Whether the promise settles in time. It is fine when it never does: the CLI doesn't wait for the timer to end. */
export async function settlesWithin(promise: Promise<unknown>, milliseconds: number): Promise<boolean> {
	let timer: NodeJS.Timeout | undefined;
	const timeout = new Promise<boolean>((resolve) => {
		timer = setTimeout(resolve, milliseconds, false).unref();
	});
	const settled = promise.then(
		() => true,
		() => true,
	);

	try {
		return await Promise.race([settled, timeout]);
	} finally {
		clearTimeout(timer);
	}
}
