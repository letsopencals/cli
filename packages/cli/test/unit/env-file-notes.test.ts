import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { envFileNotes } from '../../src/dev/env-file-notes';

const ID = 'oc_client_mine';

describe('envFileNotes', () => {
	let folder: string;
	beforeEach(() => (folder = mkdtempSync(join(tmpdir(), 'env-file-'))));
	afterEach(() => {
		vi.unstubAllEnvs();
		rmSync(folder, { recursive: true, force: true });
	});
	const notesOn = (text: string) => {
		writeFileSync(join(folder, '.env.local'), text);

		return envFileNotes(folder, ID);
	};

	it.each([
		`OPENCALS_CLIENT_ID=${ID}\nOPENCALS_CLIENT_SECRET=x`,
		`OPENCALS_CLIENT_ID="${ID}"\r\nOPENCALS_CLIENT_SECRET='x'\r\n`,
		`export OPENCALS_CLIENT_ID = ${ID} # mine\n  OPENCALS_CLIENT_SECRET = x`,
		'OPENCALS_CLIENT_SECRET=x',
		'OPENCALS_CLIENT_ID=\nOPENCALS_CLIENT_SECRET=x',
	])('has nothing to say about %j', async (text) => {
		expect(await notesOn(text)).toEqual([]);
	});

	it.each([
		'',
		'OPENCALS_CLIENT_SECRET=',
		'OPENCALS_CLIENT_SECRET=""\r\n',
		'OPENCALS_CLIENT_SECRET= # later\nA=1',
		'# OPENCALS_CLIENT_SECRET=x',
		'MY_OPENCALS_CLIENT_SECRET=x',
		'OPENCALS_CLIENT_SECRET_OLD=x',
	])('misses the secret in %j', async (text) => {
		expect(await notesOn(text)).toEqual([expect.stringContaining('has no OPENCALS_CLIENT_SECRET')]);
	});

	it('misses it without a file, unless it is set for the whole terminal', async () => {
		expect(await envFileNotes(folder, ID)).toHaveLength(1);
		vi.stubEnv('OPENCALS_CLIENT_SECRET', 'x');

		expect(await envFileNotes(folder, ID)).toEqual([]);
	});

	it('notices another app’s client id, without repeating it', async () => {
		const notes = await notesOn('OPENCALS_CLIENT_ID=oc_client_other\nOPENCALS_CLIENT_SECRET=x');

		expect(notes).toEqual([expect.stringContaining("is another app's")]);
		expect(notes.join()).not.toContain('oc_client_other');
	});
});
