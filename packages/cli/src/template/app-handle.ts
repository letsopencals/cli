const HANDLE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SHORTEST = 3;
const LONGEST = 40;
/** Names of files on the page of a published app. */
const RESERVED: readonly string[] = ['opengraph-image', 'twitter-image'];

/** `Café Notes!` becomes `cafe-notes`. The result can still break a rule, for example when no Latin letter is left. */
export function deriveHandle(name: string): string {
	return name
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-/, '')
		.slice(0, LONGEST)
		.replace(/-$/, '');
}

export function handleProblem(handle: string): string | undefined {
	if (!HANDLE.test(handle)) return 'can only have a-z, 0-9 and single hyphens between them';
	if (handle.length < SHORTEST || handle.length > LONGEST) return `must have ${SHORTEST} to ${LONGEST} characters`;

	return RESERVED.includes(handle) ? 'is reserved' : undefined;
}
