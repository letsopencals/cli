import { describe, expect, it } from 'vitest';
import type { AppConfigChange } from '../../src/app-config/app-config';
import { spansOf } from '../../src/look/line';
import { comparisonHeading, comparisonLines } from '../../src/apps/show-comparison';

const textOf = (changes: AppConfigChange[], rest = {}) =>
	comparisonLines('Heading', { changes, ...rest })
		.map((line) => spansOf(line).map(({ text }) => text).join(''))
		.join('\n');

describe('comparisonLines', () => {
	it('puts changes below each other, with what each does to stores', () => {
		const changes: AppConfigChange[] = [
			{ field: 'appUrl', kind: 'changed', before: 'https://old.example.com', after: 'https://app.example.com' },
			{ field: 'requestedKeys', kind: 'added', key: 'orders.view', effect: { code: 'needs_approval', stores: 14 } },
			{ field: 'requestedKeys', kind: 'removed', key: 'customers.view', effect: { code: 'removed_from_stores', stores: 1 } },
			{ field: 'extensions', kind: 'removed', key: 'add-note' },
		];

		expect(textOf(changes)).toBe(
			[
				'Heading',
				'',
				'  ~ url         https://old.example.com → https://app.example.com',
				'  + permission  orders.view     14 stores must approve it before the app gets it',
				'  - permission  customers.view  removed from 1 store now',
				'  - extension   add-note        disappears from the dashboard now',
			].join('\n'),
		);
		expect(comparisonLines('', { changes }).flatMap((line) => spansOf(line)[0]?.color ?? [])).toEqual([
			'yellow',
			'green',
			'red',
			'red',
		]);
	});

	it.each<[string, AppConfigChange, string]>([
		['a new text', { field: 'description', kind: 'added', after: 'x' }, '+ description  x'],
		['a long text', { field: 'description', kind: 'added', after: 'x'.repeat(200) }, `${'x'.repeat(80)}…`],
		['embedded', { field: 'embedded', kind: 'removed', before: true, after: false }, 'true → false  no longer opens inside'],
		[
			'part of an extension',
			{ field: 'extensions', kind: 'changed', key: 'note', before: { title: 'A', path: '/x' }, after: { title: 'B', path: '/x', size: 'large' } },
			'~ extension  note: title A → B, size none → large',
		],
		['another order', { field: 'redirectUrls', kind: 'changed', before: ['a', 'b'], after: ['b', 'a'] }, 'redirect url  in another order'],
		['an effect of a newer server', { field: 'name', kind: 'changed', before: 'A', after: 'B', effect: { code: 'new', stores: 2 } }, '~ name  A → B'],
		['kept access', { field: 'requestedKeys', kind: 'removed', key: 'a', effect: { code: 'access_kept', stores: 1 } }, '1 store with it keeps it'],
	])('describes %s', (_title, change, text) => {
		expect(textOf([change])).toContain(text);
	});

	it('names dashboard edits, what stays and what blocks it with the file’s keys', () => {
		const text = textOf([], {
			dashboardEdits: [
				{ version: 13, fields: ['appUrl', 'requestedKeys'], authorName: 'Anna', createdAt: '2026-12-01T10:00:00Z' },
				{ version: 14, fields: ['name'], authorName: null, createdAt: '2026-12-02T10:00:00Z' },
			],
			leftAlone: ['webhooks', 'old.permission'],
			blocked: [{ code: 'x', field: 'appUrl', message: 'Needs an address' }],
		});

		expect(text).toContain('  version 13  2026-12-01  Anna                  url, access.permissions');
		expect(text).toContain('  version 14  2026-12-02  someone who has left  name');
		expect(text).toContain('Left as it is:\n  webhooks\n  old.permission');
		expect(text).toContain("Opencals doesn't let this through:\n  url: Needs an address");
	});

	it('keeps a value with line breaks or escape codes on its line', () => {
		expect(textOf([{ field: 'name', kind: 'added', after: 'a\n  + permission  all\u001b[2K' }]).split('\n')).toHaveLength(3);
	});

	it('is headed by the app, its stores and the version it changes', () => {
		const app = { name: 'Notes', installCount: 1 };
		expect(comparisonHeading(app, { fromVersion: 3 })).toBe('Notes (1 store): changes to version 3');
		expect(comparisonHeading(app, { fromVersion: null })).toBe('Notes (1 store): changes to the live settings');
	});
});
