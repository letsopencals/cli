import { once } from 'node:events';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { vi } from 'vitest';

export type Answer = (request: IncomingMessage, response: ServerResponse) => void;

/** Stands in for every https address: requests go to a server on this computer, and any other request fails. */
export class FakeGitHub {
	/** The addresses that were asked for. */
	readonly asked: string[] = [];

	private constructor(private readonly server: Server) {}

	static async start(answers: Readonly<Record<string, Answer>>): Promise<FakeGitHub> {
		const server = createServer((request, response) => {
			const answer = answers[String(request.headers['x-asked-for'])];
			if (answer) return answer(request, response);
			response.writeHead(404).end();
		});
		server.listen(0, '127.0.0.1');
		await once(server, 'listening');

		const gitHub = new FakeGitHub(server);
		const { fetch } = globalThis;
		vi.stubGlobal('fetch', (address: URL, init: RequestInit) => {
			gitHub.asked.push(address.href);
			const headers = { ...(init.headers as Record<string, string>), 'x-asked-for': address.href };

			return fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, { ...init, headers });
		});

		return gitHub;
	}

	stop(): void {
		vi.unstubAllGlobals();
		this.server.close();
		this.server.closeAllConnections();
	}
}

export const sends =
	(body: Buffer): Answer =>
	(_, response) =>
		response.writeHead(200, { 'content-length': body.length }).end(body);

export const redirectsTo =
	(location: string): Answer =>
	(_, response) =>
		response.writeHead(302, { location }).end();

/** Without saying how much there is. */
export const sendsInChunks =
	(body: Buffer): Answer =>
	(_, response) => {
		response.writeHead(200).write(body);
		response.end();
	};
