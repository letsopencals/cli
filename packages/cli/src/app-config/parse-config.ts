import { parse, TomlError } from 'smol-toml';
import { CliError, ExitCode } from '../core/cli-error';
import { holdsSecret } from '../core/secrets';
import {
	complianceUrlProblem,
	isLocalAddress,
	isPath,
	LONGEST_ADDRESS,
	pathProblem,
	redirectUrlProblem,
	resolveAddress,
	urlProblem,
} from './addresses';
import type { AccessMode } from './app-config';
import { FILE_SCHEMA, type AppConfigFile, type DevSettings } from './config-file';
import { invalidConfig, type ConfigProblem } from './config-problems';
import { readExtensions } from './extension-rules';
import { TableReader } from './table-reader';

const FILE_KEYS = [
	'schema',
	'client_id',
	'pulled_version',
	'name',
	'description',
	'url',
	'embedded',
	'redirect_urls',
	'compliance_url',
	'access',
	'extensions',
	'dev',
];
const HIGHEST_VERSION = 2_147_483_647;
const HIGHEST_PORT = 65_535;
const MOST_REDIRECT_URLS = 5;
const MOST_PERMISSIONS = 100;
const LONGEST_PERMISSION = 100;
const ACCESS_MODES: readonly string[] = ['store', 'personal'] satisfies AccessMode[];
const ONE_LINE = /^[^\p{Cc}]+$/u;

/** What a file holds. With problems, `file` is null; the app it names and `[dev]` may still be readable. */
export interface InspectedConfig {
	file: AppConfigFile | null;
	problems: readonly ConfigProblem[];
	clientId: string | null;
	/** Null when the file has none. Undefined when it can't be read, or when the file can't be read at all. */
	dev: DevSettings | null | undefined;
}

/** The file's content. Throws `invalid_config`, naming every problem, when it breaks a rule. */
export function parseConfig(text: string, fileName: string): AppConfigFile {
	const { file, problems } = inspectConfig(text, fileName);
	if (!file) throw invalidConfig(fileName, problems);

	return file;
}

/** Throws only for a secret in the file: whatever the command, that has to be dealt with first. */
export function inspectConfig(text: string, fileName: string): InspectedConfig {
	const problems: ConfigProblem[] = [];
	assertNoSecretInText(text, fileName);
	const table = readToml(text, problems);
	if (!table) return { file: null, problems, clientId: null, dev: undefined };

	assertNoSecretInValues(table, fileName);
	if (!isKnownSchema(table.schema, problems)) {
		return { file: null, problems, clientId: null, dev: 'dev' in table ? undefined : null };
	}

	const { webhooks, ...settings } = table;
	if (webhooks !== undefined) problems.push({ key: 'webhooks', message: "can't be declared in the file yet" });
	const reader = new TableReader(settings, '', FILE_KEYS, problems);
	const clientId = reader.requiredText('client_id', {
		longest: 100,
		pattern: [/^[\w-]+$/, "must be the client id from the app's page in the dashboard"],
	});
	const dev = readDev(reader);
	const file = readFile(reader, { clientId, dev });

	return {
		file: problems.length === 0 && file ? file : null,
		problems,
		clientId: clientId ?? null,
		dev,
	};
}

function readFile(
	reader: TableReader,
	{ clientId, dev }: { clientId: string | undefined; dev: DevSettings | null | undefined },
): AppConfigFile | undefined {
	const pulledVersion = reader.optionalNumber('pulled_version', 1, HIGHEST_VERSION);
	const name = reader.requiredText('name', { longest: 100 });
	const description = reader.optionalText('description', { longest: 500, keepsSpaces: true });
	const url = readUrl(reader);
	const embedded = reader.requiredBoolean('embedded');
	const redirectUrls = readRedirectUrls(reader, url);
	const complianceUrl = readComplianceUrl(reader, url);
	const access = reader.requiredTable('access', ['modes', 'permissions']);
	const accessModes = access && readAccessModes(access);
	const permissions = access && readPermissions(access);
	const extensions = readExtensions(reader);

	if (embedded && url === null) return reader.report('embedded', 'needs url: the address the dashboard opens');
	if (
		clientId === undefined ||
		pulledVersion === undefined ||
		name === undefined ||
		description === undefined ||
		url === undefined ||
		embedded === undefined ||
		redirectUrls === undefined ||
		complianceUrl === undefined ||
		accessModes === undefined ||
		permissions === undefined ||
		extensions === undefined ||
		dev === undefined
	) {
		return undefined;
	}

	return {
		clientId,
		pulledVersion,
		name,
		description,
		url,
		embedded,
		redirectUrls: withoutRepeats(redirectUrls),
		complianceUrl,
		accessModes: withoutRepeats(accessModes),
		permissions: withoutRepeats(permissions),
		extensions,
		dev,
	};
}

function withoutRepeats<Item>(items: readonly Item[]): Item[] {
	return [...new Set(items)];
}

/** The parser's own message quotes the lines around the mistake, which may hold anything, so only its place is told. */
function readToml(text: string, problems: ConfigProblem[]): Record<string, unknown> | undefined {
	try {
		return parse(text);
	} catch (error) {
		if (!(error instanceof TomlError)) throw error;
		const [reason] = error.message.replace('Invalid TOML document: ', '').split('\n');
		problems.push({ key: `line ${error.line}, column ${error.column}`, message: `isn't valid TOML: ${reason}` });

		return undefined;
	}
}

/** Comments and broken lines count too: the file is meant to be committed. */
function assertNoSecretInText(text: string, fileName: string): void {
	const line = text.split('\n').findIndex(holdsSecret);
	if (line >= 0) throw secretFound(fileName, `on line ${line + 1}`);
}

/** Escapes can spell a secret that the text itself doesn't show. A list of what is left, as tables can nest deeply. */
function assertNoSecretInValues(table: object, fileName: string): void {
	const left: object[] = [table];

	for (let next = left.pop(); next; next = left.pop()) {
		for (const [key, value] of Object.entries(next)) {
			if (holdsSecret(key)) throw secretFound(fileName, 'in a key');
			if (typeof value === 'string' && holdsSecret(value)) throw secretFound(fileName, 'in a value');
			if (typeof value === 'object' && value !== null) left.push(value);
		}
	}
}

function secretFound(fileName: string, place: string): CliError {
	return new CliError(
		'secret_in_config',
		`${fileName} holds a secret ${place}. The file is meant to be committed, so secrets go in .env.local instead. Remove it, and if anyone else could read the file, replace the secret in the dashboard.`,
		ExitCode.WrongUsage,
	);
}

/** The rest of a file in another format can't be judged by the rules of this one. */
function isKnownSchema(schema: unknown, problems: ConfigProblem[]): boolean {
	if (schema === FILE_SCHEMA) return true;
	const isNewer = typeof schema === 'number' && schema > FILE_SCHEMA;
	const message = isNewer
		? 'is newer than this CLI knows. Update it with: npm install -g @opencals/cli@latest'
		: `must be ${FILE_SCHEMA}`;
	problems.push({ key: 'schema', message: schema === undefined ? 'is missing' : message });

	return false;
}

function readUrl(reader: TableReader): string | null | undefined {
	const url = reader.optionalText('url', { longest: LONGEST_ADDRESS });
	const problem = url && urlProblem(url);

	return problem ? reader.report('url', problem) : url;
}

function readRedirectUrls(reader: TableReader, url: string | null | undefined): string[] | undefined {
	const addresses = reader.requiredTexts('redirect_urls', MOST_REDIRECT_URLS);
	const problems = addresses?.map((address) => addressProblem(address, url, redirectUrlProblem)) ?? [];
	for (const [index, problem] of problems.entries()) {
		if (problem) reader.report(`redirect_urls[${index}]`, problem);
	}

	return problems.some(Boolean) ? undefined : addresses;
}

function readComplianceUrl(reader: TableReader, url: string | null | undefined): string | null | undefined {
	const address = reader.optionalText('compliance_url', { longest: LONGEST_ADDRESS });
	if (!address) return address;

	const isWaitingForUrl = isPath(address) && typeof url === 'string' && isLocalAddress(url);
	const problem = addressProblem(address, url, isWaitingForUrl ? redirectUrlProblem : complianceUrlProblem);

	return problem ? reader.report('compliance_url', problem) : address;
}

/** A path is judged as the full address it stands for. With a broken `url`, which is reported itself, it can't be. */
function addressProblem(
	address: string,
	url: string | null | undefined,
	problemOf: (address: string) => string | undefined,
): string | undefined {
	if (!isPath(address)) return problemOf(address);
	if (url === null) return "is a path, so the file needs url: your app's address";

	return pathProblem(address) ?? (url && problemOf(resolveAddress(address, url)));
}

function readAccessModes(access: TableReader): AccessMode[] | undefined {
	const modes = access.requiredTexts('modes', Number.POSITIVE_INFINITY);
	if (!modes) return undefined;
	if (modes.length === 0) return access.report('modes', 'needs at least one of store, personal');

	for (const [index, mode] of modes.entries()) {
		if (!ACCESS_MODES.includes(mode)) return access.report(`modes[${index}]`, 'must be store or personal');
	}

	return modes as AccessMode[];
}

/** Which permissions exist is for Opencals to say: the list grows without a new CLI. */
function readPermissions(access: TableReader): string[] | undefined {
	const permissions = access.requiredTexts('permissions', MOST_PERMISSIONS);
	const tooLong = permissions?.findIndex((permission) => permission.length > LONGEST_PERMISSION) ?? -1;

	return tooLong < 0
		? permissions
		: access.report(`permissions[${tooLong}]`, `can have at most ${LONGEST_PERMISSION} characters`);
}

function readDev(reader: TableReader): DevSettings | null | undefined {
	const table = reader.optionalTable('dev', ['command', 'port']);
	if (!table) return table;

	const command = table.requiredText('command', { longest: 1000, pattern: [ONE_LINE, 'must be one line'] });
	const port = table.optionalNumber('port', 1, HIGHEST_PORT);

	return command === undefined || port === undefined ? undefined : { command, port };
}
