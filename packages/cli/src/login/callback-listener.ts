import { timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { sendMovedTo, sendNotFound, sendPage, type ResultPage } from './result-page';

export type SignInAnswer = { kind: 'approved'; code: string } | { kind: 'cancelled' };

const LOOPBACK = '127.0.0.1';
const CALLBACK_PATH = '/callback';
const CODE = /^[A-Za-z0-9_-]{43}$/;
/** For the browser to load the page after the answer. Without a browser there, nobody waits longer than this. */
const LAST_PAGE_WAIT_MS = 2_000;

const RESULT_PAGES = {
	approved: {
		path: '/approved',
		tone: 'success',
		title: 'Go back to your terminal',
		text: 'You approved this computer. The Opencals CLI finishes signing in there, and you can close this window.',
		outcome: 'Approved in the browser',
		next: 'Finishing in your terminal',
	},
	cancelled: {
		path: '/cancelled',
		tone: 'neutral',
		title: 'Sign-in cancelled',
		text: 'The Opencals CLI was not signed in, and nothing was changed. You can close this window.',
		outcome: 'Cancelled in the browser',
		next: 'Run opencals login to try again',
	},
} as const satisfies Record<SignInAnswer['kind'], ResultPage & { path: string }>;

/**
 * Waits on this computer for the browser to bring the answer. It takes one answer, and only one that comes to the right
 * path and host with this sign-in's state. Everything else gets a 404 and changes nothing.
 */
export class CallbackListener {
	readonly answer: Promise<SignInAnswer>;
	port = 0;

	private resolveAnswer!: (answer: SignInAnswer) => void;
	private readonly pageShown: Promise<void>;
	private resolvePageShown!: () => void;
	private received: SignInAnswer | undefined;

	private constructor(
		private readonly server: Server,
		private readonly state: string,
		private readonly onForeignAnswer: () => void,
	) {
		this.answer = new Promise((resolve) => (this.resolveAnswer = resolve));
		this.pageShown = new Promise((resolve) => (this.resolvePageShown = resolve));
		server.on('request', (request, response) => this.handle(request, response));
	}

	/** Port 0 takes any free one. `onForeignAnswer` runs for an answer that belongs to another sign-in. */
	static async start(options: {
		port: number;
		state: string;
		onForeignAnswer: () => void;
	}): Promise<CallbackListener> {
		const server = createServer();
		const listener = new CallbackListener(server, options.state, options.onForeignAnswer);
		server.listen(options.port, LOOPBACK);
		await once(server, 'listening');
		listener.port = (server.address() as AddressInfo).port;

		return listener;
	}

	async close(): Promise<void> {
		if (this.received) await this.waitForLastPage();

		this.server.close();
		this.server.closeAllConnections();
	}

	private handle(request: IncomingMessage, response: ServerResponse): void {
		if (request.method !== 'GET' || request.headers.host !== `${LOOPBACK}:${this.port}`)
			return sendNotFound(response);

		const [path = '', query = ''] = (request.url ?? '').split('?', 2);
		if (path === CALLBACK_PATH && !this.received) return this.receive(new URLSearchParams(query), response);
		if (this.received && path === RESULT_PAGES[this.received.kind].path)
			return this.showResult(this.received, response);

		sendNotFound(response);
	}

	private receive(query: URLSearchParams, response: ServerResponse): void {
		if (!isSame(onlyValue(query, 'state'), this.state)) {
			this.onForeignAnswer();

			return sendNotFound(response);
		}

		const answer = readAnswer(query);
		if (!answer) return sendNotFound(response);

		this.received = answer;
		sendMovedTo(response, RESULT_PAGES[answer.kind].path);
		this.resolveAnswer(answer);
	}

	private showResult({ kind }: SignInAnswer, response: ServerResponse): void {
		response.on('finish', this.resolvePageShown);
		sendPage(response, RESULT_PAGES[kind]);
	}

	private async waitForLastPage(): Promise<void> {
		let timer: NodeJS.Timeout | undefined;
		const timeout = new Promise<void>((resolve) => (timer = setTimeout(resolve, LAST_PAGE_WAIT_MS)));

		await Promise.race([this.pageShown, timeout]);
		clearTimeout(timer);
	}
}

function readAnswer(query: URLSearchParams): SignInAnswer | undefined {
	const code = onlyValue(query, 'code');
	if (query.has('error')) return { kind: 'cancelled' };

	return CODE.test(code) ? { kind: 'approved', code } : undefined;
}

/** Empty when the parameter is missing or given more than once. */
function onlyValue(query: URLSearchParams, name: string): string {
	const values = query.getAll(name);

	return values.length === 1 ? (values[0] ?? '') : '';
}

function isSame(value: string, expected: string): boolean {
	const [left, right] = [Buffer.from(value), Buffer.from(expected)];

	return left.length === right.length && timingSafeEqual(left, right);
}
