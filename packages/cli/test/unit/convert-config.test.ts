import { describe, expect, it } from 'vitest';
import type { AppConfig, AppExtension } from '../../src/app-config/app-config';
import { moveAddress, resolveAddress, shortenAddress } from '../../src/app-config/addresses';
import { compareConfigs } from '../../src/app-config/compare-configs';
import { toAppConfig, toConfigFile, toDeployableConfig } from '../../src/app-config/convert-config';
import { EXTENSION_TARGETS } from '../../src/app-config/extension-rules';
import { parseConfig } from '../../src/app-config/parse-config';
import { withPulledVersion, writeConfig } from '../../src/app-config/write-config';
import { FULL_FILE, FULL_TEXT } from './config-examples';

const FILE = 'opencals.app.toml';
const FULL_CONFIG: AppConfig = {
	name: 'Meeting Notes',
	description: 'Notes on every booking',
	appUrl: 'https://my-app.example.com',
	embedded: true,
	redirectUrls: ['https://my-app.example.com/auth/callback', 'https://other.example.com/callback'],
	complianceUrl: 'https://my-app.example.com/api/compliance',
	accessModes: ['personal', 'store'],
	requestedKeys: ['appointments.view', 'customers.view'],
	extensions: FULL_FILE.extensions,
	webhooks: null,
};

describe('a file and the configuration it stands for', () => {
	it('turns every key into its field and back', () => {
		expect(toAppConfig(FULL_FILE)).toEqual(FULL_CONFIG);
		expect(toConfigFile(FULL_CONFIG, FULL_FILE)).toEqual(FULL_FILE);
	});

	it('gives an action the size Opencals gives it, and sorts like Opencals', () => {
		const [block, action] = FULL_FILE.extensions as [AppExtension, AppExtension];
		const { size: _size, ...withoutSize } = action;
		const config = toAppConfig({
			...FULL_FILE,
			extensions: [block, withoutSize],
			accessModes: ['store', 'personal'],
			permissions: ['b', 'a'],
		});

		expect(config.extensions).toEqual([block, { ...action, size: 'default' }]);
		expect([config.accessModes, config.requestedKeys]).toEqual([['personal', 'store'], ['a', 'b']]);
	});

	it('resolves paths against another address for app dev, and leaves full addresses', () => {
		expect(toDeployableConfig({ ...FULL_FILE, url: 'http://localhost:3000' }, 'https://tunnel.example')).toMatchObject({
			appUrl: 'https://tunnel.example',
			redirectUrls: ['https://tunnel.example/auth/callback', 'https://other.example.com/callback'],
			complianceUrl: 'https://tunnel.example/api/compliance',
		});
	});

	it('refuses to send a compliance address on this computer', () => {
		expect(() => toDeployableConfig({ ...FULL_FILE, url: 'http://localhost:3000' })).toThrow(
			"compliance_url: Set url to your app's public https address first",
		);
	});
});

describe('an address at another origin', () => {
	it.each([
		['https://a.example', ''],
		['https://a.example/', ''],
		['http://localhost:3000/dashboard', '/dashboard'],
		['https://a.example/app/?x=1#top', '/app/?x=1#top'],
		['https://a.example?x=1', '/?x=1'],
	])('%s keeps "%s"', (address, rest) => {
		expect(moveAddress(address, 'https://tunnel.example')).toBe(`https://tunnel.example${rest}`);
	});
});

describe('shortened addresses', () => {
	const url = 'https://a.example/app?x=1';

	it.each([
		['https://a.example/callback', '/callback'],
		['https://a.example/', '/'],
		['https://a.example', 'https://a.example'],
		['https://a.example.evil.com/x', 'https://a.example.evil.com/x'],
		['https://a.example:8443/x', 'https://a.example:8443/x'],
		['HTTPS://A.example/x', 'HTTPS://A.example/x'],
		['https://a.example//b.example', 'https://a.example//b.example'],
		['https://a.example/\\b.example', 'https://a.example/\\b.example'],
		['https://a.example/x/../y?z=ü', '/x/../y?z=ü'],
	])('%s is written as %s', (address, written) => {
		expect(shortenAddress(address, url)).toBe(written);
		expect(resolveAddress(written, url)).toBe(address);
	});

	it('stay full without a url', () => {
		expect(shortenAddress('https://a.example/x', null)).toBe('https://a.example/x');
	});
});

describe('writeConfig', () => {
	it('writes every key in a fixed order', () => {
		expect(writeConfig(FULL_FILE)).toBe(
			`# Your app's settings in Opencals. Safe to commit: it holds no secrets.${FULL_TEXT}`.replace(
				'# a comment',
				"# written by link and pull, don't edit",
			),
		);
	});

	it('escapes what TOML doesn’t take, and what makes text read as something else', () => {
		const name = 'a"\\\n\t\u0000\u007f\u0085\u202e\u2028é👩‍💻';
		const text = writeConfig({ ...FULL_FILE, name });

		expect(text).toContain('name = "a\\"\\\\\\n\\u0009\\u0000\\u007f\\u0085\\u202e\\u2028é👩‍💻"\n');
		expect(parseConfig(text, FILE).name).toBe(name);
	});

	it('gives the same configuration back for generated ones', () => {
		for (let seed = 1; seed <= 500; seed += 1) {
			const config = generateConfig(seed);
			const text = writeConfig(toConfigFile(config, { clientId: 'oc_client_1', pulledVersion: seed, dev: null }));
			const file = parseConfig(text, FILE);

			expect(toAppConfig(file), `seed ${seed}`).toEqual(config);
			expect(writeConfig(file), `seed ${seed}`).toBe(text);
			expect(compareConfigs(toAppConfig(file), config)).toEqual([]);
		}
	});
});

describe('withPulledVersion', () => {
	const pulled = { ...FULL_FILE, pulledVersion: 13 };

	it('changes only the number', () => {
		expect(withPulledVersion(FULL_TEXT, pulled, FILE)).toBe(FULL_TEXT.replace('= 12', '= 13'));
	});

	it('adds the line below client_id', () => {
		const text = withPulledVersion(FULL_TEXT.replace(/^pulled.*\n/m, ''), pulled, FILE);

		expect(text).toContain('client_id = "oc_client_0a1b2c3d"\npulled_version = 13\nname');
	});

	it('gives up on a line it can’t change safely', () => {
		const tricky = FULL_TEXT.replace(/^description.*$/m, 'description = """\npulled_version = 1"""').replace(
			/^pulled_version = 12.*$/m,
			'"pulled_version" = 12',
		);
		const file = parseConfig(tricky, FILE);

		expect(withPulledVersion(tricky, { ...file, pulledVersion: 13 }, FILE)).toBeUndefined();
	});
});

describe('compareConfigs', () => {
	it('names each item that differs', () => {
		const after: AppConfig = {
			...FULL_CONFIG,
			name: 'Notes',
			description: null,
			embedded: false,
			redirectUrls: ['https://new.example.com', 'https://other.example.com/callback'],
			accessModes: ['store'],
			requestedKeys: ['appointments.view', 'orders.view'],
			extensions: [{ ...(FULL_FILE.extensions[0] as AppExtension), title: 'Note' }],
		};

		expect(compareConfigs(FULL_CONFIG, after).map(({ field, kind, key }) => [field, kind, key])).toEqual([
			['name', 'changed', undefined],
			['description', 'removed', undefined],
			['embedded', 'removed', undefined],
			['redirectUrls', 'removed', 'https://my-app.example.com/auth/callback'],
			['redirectUrls', 'added', 'https://new.example.com'],
			['accessModes', 'removed', 'personal'],
			['requestedKeys', 'removed', 'customers.view'],
			['requestedKeys', 'added', 'orders.view'],
			['extensions', 'removed', 'add-note'],
			['extensions', 'changed', 'appointment-note'],
		]);
	});

	it('sees another order as one change', () => {
		const redirectUrls = FULL_CONFIG.redirectUrls.toReversed();

		expect(compareConfigs(FULL_CONFIG, { ...FULL_CONFIG, redirectUrls })).toEqual([
			{ field: 'redirectUrls', kind: 'changed', before: FULL_CONFIG.redirectUrls, after: redirectUrls },
		]);
	});
});

/** A valid configuration as Opencals stores it, the same for the same seed. */
function generateConfig(seed: number): AppConfig {
	let state = seed;
	const next = (below: number) => {
		state = (state * 48_271) % 2_147_483_647;

		return state % below;
	};
	const pick = <Item>(items: readonly Item[]) => items[next(items.length)] as Item;
	const some = <Item>(items: readonly Item[]) => items.filter(() => next(2));
	const text = () =>
		Array.from({ length: 1 + next(20) }, () => pick([...'ab \'"\\#=[]{}\n\t\r\u0001\u007f\u202e\u2028é漢😀'])).join('');
	const appUrl = pick([null, 'https://a.example', 'https://a.example:8443/base?x=1#y', 'https://münchen.example/']);
	const address = () => {
		const origin = pick(['https://a.example', 'https://a.example:8443', appUrl ? new URL(appUrl).origin : 'https://b.example']);

		return origin + pick(['', '/', '/x', '//x', '/x?y=1&z=%20', '/"quoted"', "/it's"]);
	};
	const extensions = some(EXTENSION_TARGETS).map((target, index) => ({
		handle: `e-${index}`,
		target,
		title: `t${pick(['"', '\\', 'é', '#', "'"])}`,
		path: pick(['/', '/a/', '/a-b_c.d~e%20f']),
		...(target.endsWith('.action') && { size: pick(['default', 'large']) }),
	}));

	return {
		name: `n${text()}n`,
		description: pick([null, text()]),
		appUrl,
		embedded: appUrl !== null && next(2) === 1,
		redirectUrls: [...new Set(Array.from({ length: next(6) }, address))],
		complianceUrl: pick([null, address()]),
		accessModes: pick([['store'], ['personal'], ['personal', 'store']]),
		requestedKeys: some(Array.from({ length: 30 }, (_, index) => `area${10 + index}.view`)),
		extensions: extensions.length > 0 ? extensions : null,
		webhooks: null,
	};
}
