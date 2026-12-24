import { isLoginToken } from '../credentials/credential';
import type { ApiClient } from './api-client';
import { isRecord, requireRecord, requireText, unexpectedAnswer, type UnknownRecord } from './response-reader';

export type Organization = {
	id: string;
	name: string;
};

/** Who a token stands for: a person in an organization, or for a deploy token one app. */
export type DeveloperIdentity = {
	kind: 'cli' | 'deploy';
	organization: Organization & { status: string };
	user: { email: string } | null;
	app: { id: string; name: string; clientId: string | null } | null;
	expiresAt: string;
};

export type NewLogin = {
	token: string;
	expiresAt: string;
	organization: Organization;
	user: { email: string };
};

/** The server's answer to a sign-in: the token, and the rest of it still unread. */
export interface SignInExchange {
	token: string;
	answer: UnknownRecord;
}

/** Trades the code from the browser for a login. It works once, whether it succeeds or not. */
export async function exchangeSignInCode(api: ApiClient, code: string, verifier: string): Promise<SignInExchange> {
	const answer = requireRecord(await api.send({ method: 'POST', path: '/cli/token', body: { code, verifier } }));
	const token = requireText(answer.token);
	if (!isLoginToken(token)) throw unexpectedAnswer();

	return { token, answer };
}

export function readNewLogin({ token, answer }: SignInExchange): NewLogin {
	return {
		token,
		expiresAt: requireDate(answer.expiresAt),
		organization: readOrganization(answer.organization),
		user: { email: requireText(requireRecord(answer.user).email) },
	};
}

export async function readIdentity(api: ApiClient): Promise<DeveloperIdentity> {
	const answer = requireRecord(await api.send({ method: 'GET', path: '/cli/me' }));
	const { kind, user, app } = answer;
	if (kind !== 'cli' && kind !== 'deploy') throw unexpectedAnswer();

	return {
		kind,
		organization: {
			...readOrganization(answer.organization),
			status: requireText(requireRecord(answer.organization).status),
		},
		user: isRecord(user) ? { email: requireText(user.email) } : null,
		app: isRecord(app)
			? {
					id: requireText(app.id),
					name: requireText(app.name),
					clientId: app.clientId === null ? null : requireText(app.clientId),
				}
			: null,
		expiresAt: requireDate(answer.expiresAt),
	};
}

/** Ends the client's own token on the server. */
export async function endOwnToken(api: ApiClient): Promise<void> {
	await api.send({ method: 'DELETE', path: '/cli/token' });
}

function readOrganization(value: unknown): Organization {
	const { id, name } = requireRecord(value);

	return { id: requireText(id), name: requireText(name) };
}

function requireDate(value: unknown): string {
	const text = requireText(value);
	if (Number.isNaN(Date.parse(text))) throw unexpectedAnswer();

	return text;
}
