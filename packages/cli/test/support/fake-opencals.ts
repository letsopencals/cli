import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { FakeApps } from './fake-apps';

export interface SeenRequest {
	method: string;
	path: string;
	headers: IncomingHttpHeaders;
	body: string;
}

export interface Answer {
	status: number;
	headers?: Record<string, string>;
	body?: unknown;
	/** Never answers. */
	hangs?: boolean;
	/** Answers after this many milliseconds. */
	delay?: number;
}

export interface Login {
	kind: 'cli' | 'deploy';
	organization: { id: string; name: string; status: string };
	email: string | null;
	/** The one app of a deploy token. */
	appId?: string;
}

const EXPIRES_AT = '2030-01-31T12:00:00.000Z';
/** What a deploy token is for when the test doesn't care. */
const DEFAULT_APP = { id: 'app-1', name: 'Meeting Notes', clientId: 'oci_example' };
const INVALID_CODE = { statusCode: 400, code: 'invalid_code', message: 'The sign-in code is not valid. Start again.' };
const INVALID_TOKEN = { statusCode: 401, code: 'invalid_developer_token', message: 'Invalid developer token' };

const randomText = () => randomBytes(32).toString('base64url');

/** The routes of an Opencals server that the CLI uses, with the same checks as the real one. */
export class FakeOpencals {
	readonly requests: SeenRequest[] = [];
	readonly logins = new Map<string, Login>();
	/** Every token, code and verifier seen or made. None may ever be printed. */
	readonly secrets = new Set<string>();

	readonly apps = new FakeApps((secret) => this.secret(secret));

	private readonly codes = new Map<string, Login & { challenge: string }>();
	private readonly lostAnswers = new Set<string>();
	private readonly plannedActions = new Map<string, () => void>();
	private readonly plannedAnswers = new Map<string, Answer[]>();

	private constructor(
		private readonly server: Server,
		readonly origin: string,
	) {}

	static async start(): Promise<FakeOpencals> {
		const server = createServer();
		server.listen(0, '127.0.0.1');
		await once(server, 'listening');
		const fake = new FakeOpencals(server, `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
		server.on('request', async (request, response) => {
			const seen = await fake.record(request);
			const answer = fake.answer(seen);
			if (fake.lostAnswers.delete(`${seen.method} ${seen.path}`)) return response.destroy();
			if (answer.hangs) return;
			if (answer.delay) await new Promise((resolve) => setTimeout(resolve, answer.delay));
			response.writeHead(answer.status, { 'content-type': 'application/json', ...answer.headers });
			response.end(answer.body === undefined ? undefined : JSON.stringify(answer.body));
		});
		return fake;
	}

	async stop(): Promise<void> {
		this.server.close();
		this.server.closeAllConnections();
	}

	/** What the dashboard's Approve button does. */
	approve(challenge: string, { organization = 'Example Studio', email = 'anna@example.com' } = {}): string {
		const code = this.secret(randomText());
		this.codes.set(code, {
			challenge,
			kind: 'cli',
			organization: { id: 'organization-1', name: organization, status: 'active' },
			email,
		});

		return code;
	}

	expireCodes(): void {
		this.codes.clear();
	}

	addLogin(login: Partial<Omit<Login, 'organization'>> & { organization?: string; status?: string } = {}): string {
		const { kind = 'cli', organization = 'Example Studio', status = 'active' } = login;
		const token = this.secret(`${kind === 'cli' ? 'odc' : 'odt'}_${randomText()}`);
		this.logins.set(token, {
			kind,
			organization: { id: 'organization-1', name: organization, status },
			email: kind === 'cli' ? (login.email ?? 'anna@example.com') : null,
			appId: login.appId,
		});

		return token;
	}

	/** Answers the next request to `route`, such as `GET /cli/me`, with this. */
	planAnswer(route: string, answer: Answer): void {
		this.plannedAnswers.set(route, [...(this.plannedAnswers.get(route) ?? []), answer]);
	}

	/** Does the next request to `route`, and closes the connection instead of answering. */
	loseAnswerTo(route: string): void {
		this.lostAnswers.add(route);
	}

	/** Runs just before the next request to `route` is handled. */
	before(route: string, action: () => void): void {
		this.plannedActions.set(route, action);
	}

	requestsTo(route: string): SeenRequest[] {
		return this.requests.filter(({ method, path }) => `${method} ${path}` === route);
	}

	private secret(value: string): string {
		this.secrets.add(value);

		return value;
	}

	private async record(request: IncomingMessage): Promise<SeenRequest> {
		let body = '';
		for await (const chunk of request.setEncoding('utf8')) body += chunk;
		const seen = { method: request.method ?? '', path: request.url ?? '', headers: request.headers, body };
		this.requests.push(seen);

		return seen;
	}

	private answer(request: SeenRequest): Answer {
		const route = `${request.method} ${request.path}`;
		if (route === 'POST /cli/token') this.secret(String(JSON.parse(request.body).verifier));

		this.plannedActions.get(route)?.();
		this.plannedActions.delete(route);
		const planned = this.plannedAnswers.get(route)?.shift();
		if (planned) return planned;
		if (route === 'POST /cli/token') return this.exchange(request);

		const token = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1] ?? '';
		const login = this.logins.get(token);
		if (!login) return { status: 401, body: INVALID_TOKEN };
		if (route === 'GET /cli/me') return { status: 200, body: this.identityOf(login) };
		if (route === 'DELETE /cli/token') {
			this.logins.delete(token);
			return { status: 204 };
		}

		return (
			this.apps.answer(route, request.body, login) ?? {
				status: 404,
				body: { statusCode: 404, message: `Cannot ${route}` },
			}
		);
	}

	/** The rest of the next sign-in's answer can't be read. */
	hasUnreadableSignIn = false;

	private exchange({ headers, body }: SeenRequest): Answer {
		if (headers.authorization || headers['x-api-key'] || headers.cookie) {
			return {
				status: 401,
				body: { statusCode: 401, code: 'ambiguous_credentials', message: 'Send no credential' },
			};
		}

		const { code, verifier } = JSON.parse(body) as { code: string; verifier: string };
		const login = this.codes.get(code);
		this.codes.delete(code);
		if (!login || createHash('sha256').update(verifier).digest('base64url') !== login.challenge) {
			return { status: 400, body: INVALID_CODE };
		}

		const token = this.addLogin({ organization: login.organization.name, email: login.email });

		return {
			status: 201,
			body: {
				token,
				expiresAt: this.hasUnreadableSignIn ? 'someday' : EXPIRES_AT,
				organization: { id: login.organization.id, name: login.organization.name },
				user: { email: login.email },
				addedLater: 'an older CLI ignores this',
			},
		};
	}

	private identityOf({ kind, organization, email, appId }: Login) {
		const { id, name, clientId } = this.apps.all.find((app) => app.id === appId) ?? DEFAULT_APP;

		return {
			kind,
			organization,
			user: email === null ? null : { email },
			app: kind === 'deploy' ? { id, name, clientId } : null,
			expiresAt: EXPIRES_AT,
			addedLater: { something: 'an older CLI ignores this' },
		};
	}
}
