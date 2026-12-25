import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../src/api/api-client';
import * as developerApps from '../../src/api/developer-apps';
import type { AppConfigChange } from '../../src/app-config/app-config';
import { parseConfig } from '../../src/app-config/parse-config';
import { Output } from '../../src/core/output';
import { LiveSettings } from '../../src/dev/live-settings';

const ORIGIN = 'https://new.example.com';
const FILE = 'opencals.app.toml';
const TEXT = `schema = 1
client_id = "oc_client_${'0'.repeat(32)}"
name = "Meeting Notes"
url = "https://my-app.example.com"
embedded = true
redirect_urls = []

[access]
modes = ["store"]
permissions = []
`;
const redirect = (kind: 'added' | 'removed', key: string): AppConfigChange => ({ field: 'redirectUrls', kind, key });

describe('LiveSettings on a terminal', () => {
	let folder: string;
	let printed: string;
	let live: LiveSettings;

	beforeEach(() => {
		folder = mkdtempSync(join(tmpdir(), 'live-settings-'));
		writeFileSync(join(folder, FILE), TEXT);
		vi.spyOn(process, 'cwd').mockReturnValue(folder);
		printed = '';
		const terminal = { columns: 100, write: (text: string) => (printed += text) };
		const look = { isRich: true, hasColor: false, hasOldSigns: false };
		live = new LiveSettings({
			api: {} as ApiClient,
			app: { id: 'app-1', name: 'Meeting Notes' } as developerApps.DeveloperApp,
			fileName: FILE,
			file: parseConfig(TEXT, FILE),
			origin: ORIGIN,
			output: new Output(terminal, terminal, false, { stdout: look, stderr: look }),
			stop: new AbortController().signal,
		});
	});
	afterEach(() => {
		vi.restoreAllMocks();
		rmSync(folder, { recursive: true, force: true });
	});

	const comparisonOf = (changes: AppConfigChange[], leftAlone: string[] = []) => ({
		fingerprint: 'x',
		fromVersion: 1,
		changes,
		removals: 0,
		blocked: [],
		dashboardEdits: [],
		leftAlone,
	});

	it('says after a save what Opencals left as it is', async () => {
		const comparison = comparisonOf([{ field: 'name', kind: 'changed', before: 'Old', after: 'New' }], ['webhooks']);
		vi.spyOn(developerApps, 'saveDevConfig').mockResolvedValue({ comparison } as never);
		await live.applySave();

		expect(printed).toBe('✔ Applied opencals.app.toml\n  ~ name  Old → New\n\nLeft as it is:\n  webhooks\n\n');
	});

	it('lists a removed address that no new one stands in for', () => {
		live.showChanges(
			comparisonOf([
				redirect('removed', 'https://old.example.com/callback'),
				redirect('removed', 'https://other.example.com/callback'),
				redirect('added', `${ORIGIN}/callback`),
			]),
		);

		expect(printed).toContain('- redirect url  https://other.example.com/callback');
		expect(printed).not.toContain('https://old.example.com');
		expect(printed).not.toContain(ORIGIN);
	});

	it('lists nothing when every address only follows the tunnel', () => {
		live.showChanges(
			comparisonOf([
				{ field: 'appUrl', kind: 'changed', before: 'https://old.example.com/a', after: `${ORIGIN}/a` },
				redirect('removed', 'https://old.example.com/one'),
				redirect('removed', 'https://old.example.com/two'),
				redirect('added', `${ORIGIN}/one`),
				redirect('added', `${ORIGIN}/two`),
			]),
		);

		expect(printed).toBe('');
	});
});
