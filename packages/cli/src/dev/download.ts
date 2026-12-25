import { CliError } from '../core/cli-error';

const MAX_BYTES = 100_000_000;
const MAX_REDIRECTS = 5;
const SILENCE_TIMEOUT_MS = 30_000;

export interface DownloadOptions {
	stop: AbortSignal;
	/** `total` is missing when the server doesn't say how much there is. */
	onProgress(received: number, total: number | undefined): void;
}

/** Downloads a file of a GitHub release, and follows redirects only to GitHub's own addresses. */
export async function downloadFromGitHub(address: string, options: DownloadOptions): Promise<Buffer> {
	options.stop.throwIfAborted();
	const cancel = new AbortController();
	const cancelNow = () => cancel.abort();
	const timer = setTimeout(cancelNow, SILENCE_TIMEOUT_MS);
	options.stop.addEventListener('abort', cancelNow);

	try {
		const response = await request(address, cancel.signal);
		timer.refresh();

		return await readBody(response, (received, total) => {
			timer.refresh();
			options.onProgress(received, total);
		});
	} catch (error) {
		if (options.stop.aborted || error instanceof CliError) throw error;
		if (cancel.signal.aborted) throw failed(`nothing arrived for ${SILENCE_TIMEOUT_MS / 1000} seconds`);

		throw failed(reasonOf(error));
	} finally {
		clearTimeout(timer);
		options.stop.removeEventListener('abort', cancelNow);
	}
}

async function request(address: string, signal: AbortSignal): Promise<Response> {
	let url = new URL(address);

	for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
		assertGitHub(url);
		const response = await fetch(url, {
			redirect: 'manual',
			headers: { accept: 'application/octet-stream', 'accept-encoding': 'identity' },
			signal,
		});
		const location = response.headers.get('location');

		if (response.status < 300 || response.status > 399 || !location) return response;
		await response.body?.cancel();
		url = new URL(location, url);
	}

	throw failed('there were too many redirects');
}

function assertGitHub({ protocol, hostname, port }: URL): void {
	const isGitHub = hostname === 'github.com' || hostname.endsWith('.githubusercontent.com');

	if (protocol !== 'https:' || port !== '' || !isGitHub) {
		throw failed('the download was redirected to an address that is not GitHub');
	}
}

async function readBody(response: Response, onProgress: DownloadOptions['onProgress']): Promise<Buffer> {
	if (response.status !== 200 || !response.body) throw failed(`the answer was ${response.status}`);

	const total = Number(response.headers.get('content-length')) || undefined;
	const chunks: Uint8Array[] = [];
	let received = 0;
	for await (const chunk of response.body) {
		received += chunk.byteLength;
		if (received > MAX_BYTES) throw failed('the file is larger than it can be');
		chunks.push(chunk);
		onProgress(received, total);
	}

	return Buffer.concat(chunks);
}

/** fetch keeps what went wrong in the cause of its error. */
function reasonOf(error: unknown): string {
	const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;

	return cause instanceof Error ? cause.message : String(cause);
}

function failed(reason: string): CliError {
	return new CliError(
		'download_failed',
		`The tunnel program couldn't be downloaded from GitHub: ${reason}. Try again, or run a tunnel of your own and give its address with --tunnel-url.`,
	);
}
