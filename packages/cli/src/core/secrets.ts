/** Developer tokens, app tokens, client and webhook secrets, and private API keys of Opencals. */
const SECRET =
	/(?<![A-Za-z0-9])(?:od[ct]_[\w-]{8,}|(?:oca|occ|ocr|oc_secret|ik|spk|whsec)_[\w-]{16,}|(?:sk|sfk)_[\da-f]{16,}\.[\w+/=-]{16,})/;
const EVERY_SECRET = new RegExp(SECRET, 'g');

export function holdsSecret(text: string): boolean {
	return SECRET.test(text);
}

export function replaceSecrets(text: string, replacement: string): string {
	return text.replace(EVERY_SECRET, replacement);
}
