export const LONGEST_ADDRESS = 2048;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);
/** A host of plain labels, as a parsed URL has it: international names are in their ASCII form there. */
const HOST = /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(?:\.(?!-)[a-z0-9-]{1,63}(?<!-))*$/;
const IPV6_HOST = /^\[[0-9a-f:.]+\]$/;

/** A path is resolved against the origin of `url`. */
export function isPath(value: string): boolean {
	return value.startsWith('/');
}

export function resolveAddress(value: string, url: string | null): string {
	return isPath(value) && url && URL.canParse(url) ? new URL(url).origin + value : value;
}

/** The path of an address with the same origin as `url`. `resolveAddress` gives back exactly the same text. */
export function shortenAddress(address: string, url: string | null): string {
	if (!url || !URL.canParse(url)) return address;

	const { origin } = new URL(url);
	const path = address.slice(origin.length);

	return address.startsWith(`${origin}/`) && !pathProblem(path) ? path : address;
}

/** The same page of the app at another origin, such as a tunnel's. */
export function moveAddress(address: string, origin: string): string {
	const { pathname, search, hash } = new URL(address);
	const rest = pathname + search + hash;

	return rest === '/' ? origin : origin + rest;
}

/** An http address on the developer's own computer. */
export function isLocalAddress(address: string): boolean {
	if (!URL.canParse(address)) return false;
	const { protocol, hostname } = new URL(address);

	return protocol === 'http:' && LOCAL_HOSTS.has(hostname);
}

/** `//host` and `/\host` look like paths, but a browser reads them as another host. */
export function pathProblem(path: string): string | undefined {
	return /^\/[/\\]/.test(path) ? 'must be a path that starts with one /, or a full address' : undefined;
}

/** What is wrong with the app's own address, or undefined. */
export function urlProblem(address: string): string | undefined {
	return webAddressProblem(address) ?? localOrHttpsProblem(address) ?? userInfoProblem(address);
}

/** Sign-ins return only to an address that matches exactly, so it can't have a part that never reaches the app. */
export function redirectUrlProblem(address: string): string | undefined {
	if (!isReadable(address)) return NOT_AN_ADDRESS;
	if (address.includes('#')) return "can't have a # part";

	return localOrHttpsProblem(address) ?? userInfoProblem(address) ?? lengthProblem(address);
}

export function complianceUrlProblem(address: string): string | undefined {
	return webAddressProblem(address) ?? (new URL(address).protocol === 'https:' ? undefined : 'must start with https://');
}

const NOT_AN_ADDRESS = 'must be a full address, like https://my-app.example.com';

function webAddressProblem(address: string): string | undefined {
	if (!isReadable(address) || !/^https?:\/\/[^/\\]/i.test(address)) return NOT_AN_ADDRESS;

	const { hostname, port } = new URL(address);
	if (!(HOST.test(hostname) || IPV6_HOST.test(hostname)) || port === '0') return NOT_AN_ADDRESS;

	return lengthProblem(address);
}

/** URL drops line breaks and tabs without a word, and escapes spaces. */
function isReadable(address: string): boolean {
	return !/[\s<>]/.test(address) && URL.canParse(address);
}

function localOrHttpsProblem(address: string): string | undefined {
	const isAllowed = new URL(address).protocol === 'https:' || isLocalAddress(address);

	return isAllowed ? undefined : 'must start with https://. Only localhost and 127.0.0.1 can use http://';
}

function userInfoProblem(address: string): string | undefined {
	const { username, password } = new URL(address);

	return username || password ? "can't have a user name or password in it" : undefined;
}

function lengthProblem(address: string): string | undefined {
	return address.length > LONGEST_ADDRESS ? `can have at most ${LONGEST_ADDRESS} characters` : undefined;
}
