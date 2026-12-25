import { createHash } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { OPENCALS_LOGO } from './opencals-logo';
import { RESULT_PAGE_STYLE } from './result-page-style';

export interface ResultPage {
	tone: 'success' | 'neutral';
	title: string;
	text: string;
	/** The two lines the drawn terminal shows under the command. */
	outcome: string;
	next: string;
}

const STYLE_HASH = createHash('sha256').update(RESULT_PAGE_STYLE).digest('base64');

/** The page holds nothing secret and loads nothing; these keep it so, and its address out of caches and referrers. */
const HEADERS = {
	'cache-control': 'no-store',
	'referrer-policy': 'no-referrer',
	'content-security-policy': `default-src 'none'; style-src 'sha256-${STYLE_HASH}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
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

/** One self-contained answer: the CLI stops listening right after it, so the page can't load anything else. */
export function sendPage(response: ServerResponse, page: ResultPage): void {
	response.writeHead(200, { ...HEADERS, 'content-type': 'text/html; charset=utf-8' }).end(render(page));
}

function render({ tone, title, text, outcome, next }: ResultPage): string {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>${title} · Opencals CLI</title>
<style>${RESULT_PAGE_STYLE}</style>
</head>
<body class="${tone}">
<main>
<header>${OPENCALS_LOGO}<span>Opencals <b>CLI</b></span></header>
<h1>${title}</h1>
<p>${text}</p>
<div class="terminal" aria-hidden="true">
<div class="bar"><i></i><i></i><i></i><span>opencals login</span></div>
<div class="lines">
<div class="line"><span class="prompt">$</span>opencals login</div>
<div class="line outcome"><span class="mark">${tone === 'success' ? '✓' : '×'}</span>${outcome}</div>
<div class="line next"><span class="prompt">›</span>${next}<span class="cursor"></span></div>
</div>
</div>
</main>
</body>
</html>
`;
}
