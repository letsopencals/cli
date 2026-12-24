import { createHash, randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import { plainLine } from '../core/plain-text';

const LONGEST_COMPUTER_NAME = 80;

/** What proves that the code from the browser answers this sign-in and no other. */
export interface SignInRequest {
	/** Sent only to exchange the code. Never part of an address, an argument or a message. */
	verifier: string;
	challenge: string;
	state: string;
	/** Shown in the terminal and on the page, for the person to compare. */
	matchingCode: string;
}

export function createSignInRequest(): SignInRequest {
	const verifier = randomText();
	const challenge = createHash('sha256').update(verifier).digest('base64url');

	return { verifier, challenge, state: randomText(), matchingCode: matchingCodeOf(challenge) };
}

/** The dashboard computes the same from the challenge in the address. */
export function matchingCodeOf(challenge: string): string {
	const digits = createHash('sha256')
		.update(`opencals-cli-login:${challenge}`)
		.digest('hex')
		.slice(0, 8)
		.toUpperCase();

	return `${digits.slice(0, 4)}-${digits.slice(4)}`;
}

/** The dashboard refuses parameters it doesn't know, so none may be added here before it knows them. */
export function signInAddress(dashboardOrigin: string, { challenge, state }: SignInRequest, port: number): string {
	const parameters = new URLSearchParams({ challenge, state, port: String(port), name: computerName() });

	return `${dashboardOrigin}/cli/login?${parameters}`;
}

function computerName(): string {
	return plainLine(hostname()).trim().slice(0, LONGEST_COMPUTER_NAME).trim() || 'Unnamed computer';
}

function randomText(): string {
	return randomBytes(32).toString('base64url');
}
