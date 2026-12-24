import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createSignInRequest, matchingCodeOf, signInAddress } from '../../src/login/sign-in-request';

describe('sign-in request', () => {
	it.each([
		['E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM', 'EC5A-E2A1'],
		['A'.repeat(43), '9998-6088'],
	])('shows the same code for %s as the dashboard', (challenge, code) => {
		expect(matchingCodeOf(challenge)).toBe(code);
	});

	it('makes a new verifier, challenge and state each time', () => {
		const [first, second] = [createSignInRequest(), createSignInRequest()];

		for (const value of [first.verifier, first.challenge, first.state])
			expect(value).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(first.challenge).toBe(createHash('sha256').update(first.verifier).digest('base64url'));
		expect(new Set([first.verifier, first.state, second.verifier, second.state]).size).toBe(4);
	});

	it('sends the dashboard exactly the parameters it knows, and not the verifier', () => {
		const request = createSignInRequest();
		const address = new URL(signInAddress('https://app.example.com', request, 51234));

		expect([...address.searchParams.keys()]).toEqual(['challenge', 'state', 'port', 'name']);
		expect(address.searchParams.get('port')).toBe('51234');
		expect(address.searchParams.get('name')).toMatch(/^.{1,80}$/);
		expect(address.href).not.toContain(request.verifier);
	});
});
