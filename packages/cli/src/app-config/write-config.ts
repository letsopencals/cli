import type { AppExtension } from './app-config';
import { FILE_SCHEMA, type AppConfigFile, type DevSettings } from './config-file';
import { parseConfig } from './parse-config';

type TomlValue = string | number | boolean | readonly string[];

const HEADER = "# Your app's settings in Opencals. Safe to commit: it holds no secrets.";
const LONGEST_LIST_LINE = 100;

/** Characters TOML doesn't take as they are, and invisible ones that make a line read as something else. */
const ESCAPED = /[\p{Cc}\p{Bidi_Control}\u2028\u2029"\\]/gu;
const PULLED_VERSION_LINE = /^pulled_version[ \t]*=[ \t]*\d+/m;
const CLIENT_ID_LINE = /^client_id[ \t]*=.*$/m;

/** The whole file, always in the same order. Parsing it gives the same content back. */
export function writeConfig(file: AppConfigFile): string {
	const sections = [
		[
			HEADER,
			keyLine('schema', FILE_SCHEMA),
			keyLine('client_id', file.clientId),
			...(file.pulledVersion === null
				? []
				: [`${keyLine('pulled_version', file.pulledVersion)} # written by link and pull, don't edit`]),
			keyLine('name', file.name),
			...optionalLine('description', file.description),
			...optionalLine('url', file.url),
			keyLine('embedded', file.embedded),
			keyLine('redirect_urls', file.redirectUrls),
			...optionalLine('compliance_url', file.complianceUrl),
		],
		['[access]', keyLine('modes', file.accessModes), keyLine('permissions', file.permissions)],
		...file.extensions.map(extensionLines),
		...(file.dev ? [devLines(file.dev)] : []),
	];

	return `${sections.map((lines) => lines.join('\n')).join('\n\n')}\n`;
}

/** The text with only its `pulled_version` changed, comments and layout included. Undefined when that isn't possible. */
export function withPulledVersion(text: string, file: AppConfigFile, fileName: string): string | undefined {
	const line = `pulled_version = ${file.pulledVersion}`;
	const changed = PULLED_VERSION_LINE.test(text)
		? text.replace(PULLED_VERSION_LINE, line)
		: text.replace(CLIENT_ID_LINE, `$&\n${line}`);
	const isAsExpected = writeConfig(parseConfig(changed, fileName)) === writeConfig(file);

	return isAsExpected ? changed : undefined;
}

function extensionLines({ handle, target, title, path, size }: AppExtension): string[] {
	return [
		'[[extensions]]',
		keyLine('handle', handle),
		keyLine('target', target),
		keyLine('title', title),
		keyLine('path', path),
		...optionalLine('size', size ?? null),
	];
}

function devLines({ command, port }: DevSettings): string[] {
	return ['[dev]', keyLine('command', command), ...(port === null ? [] : [keyLine('port', port)])];
}

function optionalLine(key: string, value: string | null): string[] {
	return value === null ? [] : [keyLine(key, value)];
}

function keyLine(key: string, value: TomlValue): string {
	return `${key} = ${tomlValue(value)}`;
}

function tomlValue(value: TomlValue): string {
	if (typeof value === 'string') return tomlText(value);
	if (typeof value !== 'object') return String(value);

	const line = `[${value.map(tomlText).join(', ')}]`;

	return line.length > LONGEST_LIST_LINE ? `[\n${value.map((text) => `\t${tomlText(text)},\n`).join('')}]` : line;
}

function tomlText(text: string): string {
	return `"${text.replace(ESCAPED, escapeCharacter)}"`;
}

function escapeCharacter(character: string): string {
	if (character === '"' || character === '\\') return `\\${character}`;
	if (character === '\n') return '\\n';

	return `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`;
}
