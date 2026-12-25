import { ApiError } from '../api/api-error';
import { isRecord, optionalText } from '../api/response-reader';
import { fileKeyOf } from '../app-config/app-config';
import { invalidConfig, type ConfigProblem } from '../app-config/config-problems';

/** The setting each code is about, when the answer doesn't name it. */
const FIELD_OF_CODE: Readonly<Record<string, string>> = {
	INVALID_APP_URL: 'appUrl',
	INVALID_REDIRECT_URL: 'redirectUrls',
	UNKNOWN_PERMISSION: 'requestedKeys',
	KEY_NOT_GRANTABLE: 'requestedKeys',
	config_schema_unsupported: 'schema',
	webhooks_not_supported: 'webhooks',
};
const REASONS: Readonly<Record<string, string>> = {
	invalid: "isn't valid",
	duplicate: 'is used twice',
	too_long: 'is too long',
	too_many: 'is used too often',
	not_allowed: "isn't allowed here",
};

/**
 * Opencals' refusal of a configuration as `invalid_config`, each problem under its key in the file. Any other error
 * comes back as it is.
 */
export function withFileKeys(error: unknown, fileName: string): unknown {
	if (!(error instanceof ApiError) || error.status !== 400) return error;
	const problems = [...fieldProblems(error), ...extensionProblems(error), ...codeProblems(error)];

	return problems.length > 0 ? invalidConfig(fileName, problems) : error;
}

/** `errors: [{ property, messages }]`, with properties like `config.extensions.0.path`. */
function fieldProblems({ body }: ApiError): ConfigProblem[] {
	return recordsIn(body.errors).map(({ property, messages }) => ({
		key: fileKeyOfPath(optionalText(property) ?? ''),
		message: Array.isArray(messages) ? messages.map(String).join('. ') : "isn't valid",
	}));
}

/** `details: [{ index, field, reason }]` of `extensions_invalid`. */
function extensionProblems({ body }: ApiError): ConfigProblem[] {
	return recordsIn(body.details).map(({ index, field, reason }) => ({
		key: field === 'extensions' ? 'extensions' : `extensions[${index}].${field}`,
		message: REASONS[String(reason)] ?? "isn't valid",
	}));
}

function codeProblems({ code, body }: ApiError): ConfigProblem[] {
	const field = Object.hasOwn(FIELD_OF_CODE, code) ? FIELD_OF_CODE[code] : undefined;
	if (!field) return [];
	const named = [body.keys, body.urls].filter(Array.isArray).flat().map(String);
	const message = optionalText(body.message) ?? "isn't valid";

	return [{ key: fileKeyOf(field), message: named.length > 0 ? `${message}: ${named.join(', ')}` : message }];
}

function fileKeyOfPath(property: string): string {
	const [field = '', ...rest] = property.replace(/^config\.(?=.)/, '').split('.');

	return rest.reduce((key, part) => (/^\d+$/.test(part) ? `${key}[${part}]` : `${key}.${part}`), fileKeyOf(field));
}

function recordsIn(value: unknown): Readonly<Record<string, unknown>>[] {
	return Array.isArray(value) ? value.filter(isRecord) : [];
}
