// Prints what cloudflared prints. FAKE_TUNNEL says how it goes; what it was started with goes into the current folder.
import { writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { createInterface } from 'node:readline';

const mode = process.env.FAKE_TUNNEL;
const log = (text) => console.error(`2026-01-01T00:00:00Z ${text}`);

writeFileSync('started.json', JSON.stringify({ args: process.argv.slice(2), environment: process.env }));
log('INF Requesting new quick Tunnel on trycloudflare.com...');

if (mode === 'refused') {
	log('ERR failed to request quick Tunnel: Post "https://api.trycloudflare.com/tunnel": 429 Too Many Requests');
	process.exit(1);
}
if (mode === 'takes the port') {
	const { port } = new URL(process.argv.at(-1));
	await once(createServer().listen(Number(port), '127.0.0.1'), 'listening');
}
if (mode === 'odd addresses') {
	log('INF |  https://api.trycloudflare.com  |');
	log('INF |  http://plain-name.trycloudflare.com  |');
	log('INF |  https://some-name.trycloudflare.com.example.com  |');
	log('INF |  https://some-name.trycloudflare.com/path  |');
	log('INF |  https://user@some-name.trycloudflare.com  |');
	log('INF |  https://example.com/?https://some-name.trycloudflare.com  |');
	log('INF |  https://two.names.trycloudflare.com  |');
}
if (mode !== 'no address' && mode !== 'odd addresses') {
	log('INF |  Your quick Tunnel has been created! Visit it at:  |');
	log('INF |  https://four-words-in-one.trycloudflare.com       |');
}
if (mode === 'works') log('INF Registered tunnel connection connIndex=0 event=0 location=lhr01 protocol=quic');

createInterface({ input: process.stdin });
