import type { ServerResponse } from 'node:http';

/** The page holds nothing secret and loads nothing; these keep it so, and its address out of caches and referrers. */
const HEADERS = {
	'cache-control': 'no-store',
	'referrer-policy': 'no-referrer',
	'content-security-policy': "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
	'x-content-type-options': 'nosniff',
	connection: 'close',
};

export function sendNotFound(response: ServerResponse): void {
	response.writeHead(404, HEADERS).end();
}

/** Moves the browser on, so that the code doesn't stay in its address bar. */
export function sendMovedTo(response: ServerResponse, path: string): void {
	response.writeHead(303, { ...HEADERS, location: path }).end();
}

export function sendPage(response: ServerResponse, title: string, text: string): void {
	response.writeHead(200, { ...HEADERS, 'content-type': 'text/html; charset=utf-8' }).end(
		`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title></head>
<body><h1>${title}</h1><p>${text}</p></body>
</html>
`,
	);
}
