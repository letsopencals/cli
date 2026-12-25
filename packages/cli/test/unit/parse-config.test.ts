import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { parse } from 'smol-toml';
import { describe, expect, it } from 'vitest';
import { configNotes } from '../../src/app-config/convert-config';
import { EXTENSION_TARGETS } from '../../src/app-config/extension-rules';
import { inspectConfig, parseConfig } from '../../src/app-config/parse-config';
import { writeConfig } from '../../src/app-config/write-config';
import { CliError } from '../../src/core/cli-error';
import { FULL_FILE, FULL_TEXT, SMALLEST_TEXT, withLine } from './config-examples';

const FILE = 'opencals.app.toml';
const problemsOf = (text: string) => inspectConfig(text, FILE).problems.map(({ key, message }) => `${key}: ${message}`);

const extension = (values: Record<string, string> = {}) =>
	[
		'[[extensions]]',
		...Object.entries({ handle: 'note', target: 'order.details.action', title: 'Note', path: '/note', ...values }).map(
			([key, value]) => `${key} = "${value}"`,
		),
	].join('\n');
const extensions = (list: string[]) => `${FULL_TEXT.slice(0, FULL_TEXT.indexOf('[[extensions]]'))}${list.join('\n')}\n`;
const quoted = (items: string[]) => items.map((item) => `"${item}"`).join(', ');

/** Rules an editor can check too. */
const BROKEN_FOR_BOTH: [string, string, string][] = [
	['schema is missing', withLine('schema', ''), 'schema: is missing'],
	['schema is a text', withLine('schema', 'schema = "1"'), 'schema: must be 1'],
	['schema is newer', withLine('schema', 'schema = 2'), 'schema: is newer than this CLI knows'],
	['client_id is missing', withLine('client_id', ''), 'client_id: is missing'],
	['client_id is something else', withLine('client_id', 'client_id = "a b"'), 'client_id: must be the client id'],
	['pulled_version is no version', withLine('pulled', 'pulled_version = 0'), 'pulled_version: must be a whole number'],
	['pulled_version is a fraction', withLine('pulled', 'pulled_version = 1.5'), 'pulled_version: must be a whole number'],
	['name is missing', withLine('name', ''), 'name: is missing'],
	['name is only spaces', withLine('name', 'name = "  "'), "name: can't be empty"],
	['name is too long', withLine('name', `name = "${'x'.repeat(101)}"`), 'name: can have at most 100 characters'],
	['name is a number', withLine('name', 'name = 1'), 'name: must be a text'],
	['description is empty', withLine('desc', 'description = ""'), "description: can't be empty"],
	['description is too long', withLine('desc', `description = "${'x'.repeat(501)}"`), 'description: can have at most 500'],
	['url is not an address', withLine('url', 'url = "my-app"'), 'url: must be a full address'],
	['url has a space', withLine('url', 'url = "https://my-app.example.com/a b"'), 'url: must be a full address'],
	['url is too long', withLine('url', `url = "https://a.com/${'x'.repeat(2048)}"`), 'url: can have at most 2048'],
	['embedded is missing', withLine('embedded', ''), 'embedded: is missing'],
	['embedded is a text', withLine('embedded', 'embedded = "yes"'), 'embedded: must be true or false'],
	['embedded without url', SMALLEST_TEXT.replace('embedded = false', 'embedded = true'), 'embedded: needs url'],
	['redirect_urls is missing', withLine('redirect', ''), 'redirect_urls: is missing'],
	['redirect_urls is a text', withLine('redirect', 'redirect_urls = "/a"'), 'redirect_urls: must be a list'],
	['a redirect url is a number', withLine('redirect', 'redirect_urls = ["/a", 1]'), 'redirect_urls[1]: must be a text'],
	[
		'too many redirect urls',
		withLine('redirect', `redirect_urls = [${quoted(['/1', '/2', '/3', '/4', '/5', '/6'])}]`),
		'redirect_urls: can have at most 5',
	],
	['a redirect url with a #', withLine('redirect', 'redirect_urls = ["/a#b"]'), "redirect_urls[0]: can't have a # part"],
	['a redirect path to another host', withLine('redirect', 'redirect_urls = ["//evil.example"]'), 'starts with one /'],
	['a compliance path to another host', withLine('compl', 'compliance_url = "/\\\\evil.example"'), 'starts with one /'],
	['compliance_url without https', withLine('compl', 'compliance_url = "http://a.com/x"'), 'must start with https://'],
	['access is missing', SMALLEST_TEXT.slice(0, SMALLEST_TEXT.indexOf('[access]')), 'access: is missing'],
	['modes is empty', withLine('modes', 'modes = []'), 'access.modes: needs at least one'],
	['an unknown mode', withLine('modes', 'modes = ["store", "all"]'), 'access.modes[1]: must be store or personal'],
	['modes is missing', withLine('modes', ''), 'access.modes: is missing'],
	['permissions is missing', withLine('permissions', ''), 'access.permissions: is missing'],
	['an empty permission', withLine('permissions', 'permissions = [""]'), 'access.permissions[0]: must be a text'],
	[
		'too many permissions',
		withLine('permissions', `permissions = [${quoted(Array.from({ length: 101 }, (_, index) => `p${index}`))}]`),
		'access.permissions: can have at most 100',
	],
	[
		'a permission is too long',
		withLine('permissions', `permissions = ["${'x'.repeat(101)}"]`),
		'access.permissions[0]: can have at most 100 characters',
	],
	['an extension without a title', extensions([extension().replace('title = "Note"\n', '')]), 'extensions[0].title: is missing'],
	['an extension with a bad handle', extensions([extension({ handle: 'Note' })]), 'extensions[0].handle: can only have'],
	['an unknown target', extensions([extension({ target: 'order.block' })]), 'extensions[0].target: must be one of'],
	['a long title', extensions([extension({ title: 'x'.repeat(41) })]), 'extensions[0].title: can have at most 40'],
	['a full address as path', extensions([extension({ path: 'https://a.com' })]), 'extensions[0].path: must be a path'],
	['a path with a query', extensions([extension({ path: '/a?b' })]), 'extensions[0].path: must be a path'],
	['an unknown size', extensions([extension({ size: 'huge' })]), 'extensions[0].size: must be default or large'],
	[
		'a block with a size',
		extensions([extension({ target: 'order.details.block', size: 'large' })]),
		'extensions[0].size: is only for actions',
	],
	['an unknown key of an extension', extensions([extension({ colour: 'red' })]), "extensions[0].colour: isn't a key"],
	['extensions is a table', extensions(['[extensions]']), 'extensions: must be written as [[extensions]]'],
	['dev without a command', withLine('command', ''), 'dev.command: is missing'],
	['dev with a port that is none', withLine('port', 'port = 70000'), 'dev.port: must be a whole number'],
	['dev with two lines', withLine('command', 'command = "one\\ntwo"'), 'dev.command: must be one line'],
	['dev is a value', `dev = 1\n${SMALLEST_TEXT}`, 'dev: must be a table'],
	['webhooks', `${FULL_TEXT}\n[webhooks]\napi_version = "2027-01"`, "webhooks: can't be declared in the file yet"],
	['an unknown key', withLine('desc', 'descripton = "x"'), "descripton: isn't a key of this file. Did you mean description?"],
	['an unknown key of access', withLine('modes', 'modes = ["store"]\nmode = ["store"]'), 'access.mode: isn\'t a key of this file. Did you mean access.modes?'],
	['a key in another case', withLine('redirect', 'redirect_urls = []\nredirectUrls = []'), 'Did you mean redirect_urls?'],
	['a __proto__ key', `${SMALLEST_TEXT}\n[__proto__]\nname = "x"`, "__proto__: isn't a key of this file."],
];

/** Rules that need more than a look at one value. */
const BROKEN_FOR_THE_CLI: [string, string, string][] = [
	['name is a date', withLine('name', 'name = 2026-01-01'), 'name: must be a text'],
	['a title with too many emoji', extensions([extension({ title: '😀'.repeat(21) })]), 'extensions[0].title: can have at most 40'],
	['url without https', withLine('url', 'url = "http://a.com"'), 'url: must start with https://'],
	['url with a password', withLine('url', 'url = "https://user:word@example.com"'), "url: can't have a user name or password"],
	['url with a host that is none', withLine('url', 'url = "https://my_app.example.com"'), 'url: must be a full address'],
	['a redirect url without https', withLine('redirect', 'redirect_urls = ["http://a.com/x"]'), 'redirect_urls[0]: must start'],
	['a redirect path without url', SMALLEST_TEXT.replace('[]', '["/a"]'), 'redirect_urls[0]: is a path, so the file needs url'],
	['two extensions with one handle', extensions([extension(), extension()]), 'extensions[1].handle: is used by another'],
	[
		'two blocks on one page',
		extensions(['a', 'b'].map((handle) => extension({ handle, target: 'order.details.block' }))),
		'extensions[1].target: can be used at most once',
	],
	[
		'six actions on one page',
		extensions(Array.from({ length: 6 }, (_, index) => extension({ handle: `note-${index}` }))),
		'extensions[5].target: can be used at most 5 times',
	],
	['a path with ..', extensions([extension({ path: '/a/../b' })]), 'extensions[0].path: must be a path'],
	['a path with an encoded /', extensions([extension({ path: '/a%2Fb' })]), 'extensions[0].path: must be a path'],
	['a path with a broken escape', extensions([extension({ path: '/a%zz' })]), 'extensions[0].path: must be a path'],
	['a title with a line break', extensions([extension({ title: 'a\\nb' })]), "extensions[0].title: can't have line breaks"],
];

describe('parseConfig', () => {
	it('reads every key', () => {
		expect(parseConfig(FULL_TEXT, FILE)).toEqual(FULL_FILE);
	});

	it('takes [dev] without a port, and writes none', () => {
		const file = parseConfig(withLine('port', ''), FILE);

		expect(file.dev).toEqual({ command: 'npm run dev', port: null });
		expect(writeConfig(file)).toMatch(/\[dev\]\ncommand = "npm run dev"\n$/);
	});

	it('reads a file with only what is needed', () => {
		expect(parseConfig(SMALLEST_TEXT, FILE)).toEqual({
			clientId: 'oc_client_0a1b2c3d',
			pulledVersion: null,
			name: 'Meeting Notes',
			description: null,
			url: null,
			embedded: false,
			redirectUrls: [],
			complianceUrl: null,
			accessModes: ['store'],
			permissions: [],
			extensions: [],
			dev: null,
		});
	});

	it.each([...BROKEN_FOR_BOTH, ...BROKEN_FOR_THE_CLI])('refuses a file where %s', (_title, text, problem) => {
		expect(problemsOf(text)).toEqual([expect.stringContaining(problem)]);
	});

	it('names every problem at once, with exit code 2', () => {
		const text = withLine('url', 'url = "http://a.com"').replace('modes = ', 'modus = ').replace('port = 3000', 'port = 0');
		const error = (() => {
			try {
				parseConfig(text, FILE);
			} catch (thrown) {
				return thrown as CliError;
			}
			throw new Error('nothing thrown');
		})();

		expect(error).toMatchObject({ code: 'invalid_config', exitCode: 2 });
		expect(error.message.split('\n').map((line) => line.split(':')[0])).toEqual([
			"opencals.app.toml isn't valid",
			'  dev.port',
			'  url',
			'  access.modus',
			'  access.modes',
		]);
	});

	it('refuses more than 20 extensions, as the schema does', () => {
		const text = extensions(Array.from({ length: 21 }, (_, index) => extension({ handle: `note-${index}` })));

		expect(problemsOf(text)).toContain('extensions: can have at most 20');
	});

	it('takes repeated values once, and spaces around a value away', () => {
		const text = withLine('redirect', 'redirect_urls = ["/a", " /a ", "/b"]').replace('"Meeting Notes"', '" Meeting Notes "');

		expect(parseConfig(text, FILE)).toMatchObject({ name: 'Meeting Notes', redirectUrls: ['/a', '/b'] });
	});

	it.each(['http://localhost:3000', 'http://127.0.0.1:3000/app', 'https://münchen.example', 'https://[::1]:8443'])(
		'takes %s as url',
		(url) => {
			expect(problemsOf(withLine('url', `url = "${url}"`).replace(/^compliance.*$/m, ''))).toEqual([]);
		},
	);

	it('only notes a compliance path while url is on this computer', () => {
		const local = parseConfig(withLine('url', 'url = "http://localhost:3000"'), FILE);

		expect(configNotes(local)).toEqual([expect.stringMatching(/^compliance_url: before you deploy, set url/)]);
		expect(configNotes(FULL_FILE)).toEqual([]);
		expect(configNotes({ ...FULL_FILE, embedded: false })).toEqual([expect.stringMatching(/^extensions: /)]);
	});

	it('keeps the app and [dev] readable in a file with problems', () => {
		expect(inspectConfig(withLine('name', ''), FILE)).toMatchObject({
			file: null,
			clientId: FULL_FILE.clientId,
			dev: FULL_FILE.dev,
		});
	});
});

describe('a hostile file', () => {
	it('is told where it isn’t TOML, without quoting it', () => {
		expect(problemsOf('name = "private text\nschema = 1')).toEqual([
			expect.stringMatching(/^line \d+, column \d+: isn't valid TOML: [\w ,-]+$/),
		]);
	});

	const secrets = [
		`odc_${'x'.repeat(43)}`,
		`odt_${'x'.repeat(43)}`,
		`oc_${'secret'}_${'x'.repeat(43)}`,
		`wh${'sec'}_${'x'.repeat(43)}`,
		`s${'pk'}_${'0a'.repeat(8)}.${'x'.repeat(32)}`,
		`s${'k'}_${'0a'.repeat(8)}.${'x'.repeat(32)}`,
	];
	it.each(secrets)('with a secret stops everything (%#)', (secret) => {
		const places = [
			withLine('desc', `description = "Use ${secret} here"`),
			withLine('pulled', `pulled_version = 12 # ${secret}`),
			withLine('desc', `"${secret}" = 1`),
			withLine('desc', `description = "\\u${secret.charCodeAt(0).toString(16).padStart(4, '0')}${secret.slice(1)}"`),
			`${secret} this isn't TOML`,
		];

		for (const text of places) {
			expect(() => inspectConfig(text, FILE)).toThrow(expect.objectContaining({ code: 'secret_in_config', exitCode: 2 }));
			expect(() => inspectConfig(text, FILE)).not.toThrow(secret);
		}
	});

	it('doesn’t change any object through its keys', () => {
		inspectConfig(`${SMALLEST_TEXT}\n[__proto__]\npolluted = true\n[constructor.prototype]\npolluted = true`, FILE);

		expect(({} as Record<string, unknown>).polluted).toBeUndefined();
	});

	it('with thousands of keys gets a short answer', () => {
		const text = `${Array.from({ length: 5000 }, (_, index) => `${'k'.repeat(200)}${index} = 1`).join('\n')}${SMALLEST_TEXT}`;

		expect(() => parseConfig(text, FILE)).toThrow(/and 4970 more$/);
		expect(() => parseConfig(text, FILE)).toThrow(expect.objectContaining({ message: expect.not.stringMatching(/k{100}/) }));
	});

	it.each([`x = ${'['.repeat(100_000)}`, `x${'.x'.repeat(100_000)} = 1`])('nested deeply is refused (%#)', (text) => {
		expect(problemsOf(text)).not.toEqual([]);
	});
});

describe('the schema for editors', () => {
	const schema = JSON.parse(readFileSync(new URL('../../schema/opencals.app.schema.json', import.meta.url), 'utf8'));
	const isValid = new Ajv({ strict: false }).compile(schema);
	const plain = (text: string) => JSON.parse(JSON.stringify(parse(text)));

	it.each([
		['full', FULL_TEXT],
		['smallest', SMALLEST_TEXT],
		['portless', withLine('port', '')],
		['local', withLine('url', 'url = "http://localhost:3000"')],
	])('takes the %s file', (_title, text) => {
		expect(isValid(plain(text))).toBe(true);
	});

	it.each(BROKEN_FOR_BOTH)('refuses a file where %s', (_title, text) => {
		expect(isValid(plain(text))).toBe(false);
	});

	it.each(BROKEN_FOR_THE_CLI)('leaves it to the CLI that %s', (_title, text) => {
		expect(isValid(plain(text))).toBe(true);
	});

	it('has exactly the keys and targets the CLI knows', () => {
		const known = parse(FULL_TEXT) as Record<string, Record<string, unknown> & Record<string, unknown>[]>;
		const { access, extensions: entries, dev } = schema.properties;

		expect(Object.keys(schema.properties).sort()).toEqual(Object.keys(known).sort());
		expect(Object.keys(access.properties).sort()).toEqual(Object.keys(known.access ?? {}).sort());
		expect(Object.keys(entries.items.properties).sort()).toEqual(Object.keys(known.extensions?.[1] ?? {}).sort());
		expect(Object.keys(dev.properties).sort()).toEqual(Object.keys(known.dev ?? {}).sort());
		expect(entries.items.properties.target.enum).toEqual(EXTENSION_TARGETS);
	});
});
