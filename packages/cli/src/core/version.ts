import { readFileSync } from 'node:fs';

export const CLI_VERSION = readVersion();

function readVersion(): string {
	const manifest: unknown = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
	if (typeof manifest !== 'object' || manifest === null || !('version' in manifest)) {
		throw new Error('package.json has no version');
	}

	return String(manifest.version);
}
