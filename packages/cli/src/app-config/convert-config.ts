import { CliError, ExitCode } from '../core/cli-error';
import { isLocalAddress, isPath, resolveAddress, shortenAddress } from './addresses';
import type { AppConfig } from './app-config';
import type { AppConfigFile } from './config-file';
import { isActionTarget } from './extension-rules';

/**
 * The configuration a file stands for, in the form Opencals stores it: full addresses, sorted modes and permissions.
 * `url` replaces the file's own address, for `app dev`; paths are resolved against its origin.
 */
export function toAppConfig(file: AppConfigFile, url: string | null = file.url): AppConfig {
	return {
		name: file.name,
		description: file.description,
		appUrl: url,
		embedded: file.embedded,
		redirectUrls: [...new Set(file.redirectUrls.map((address) => resolveAddress(address, url)))],
		complianceUrl: file.complianceUrl && resolveAddress(file.complianceUrl, url),
		accessModes: [...file.accessModes].sort(),
		requestedKeys: [...file.permissions].sort(),
		extensions: file.extensions.length > 0 ? file.extensions.map(withSize) : null,
		webhooks: null,
	};
}

/** The same for sending it. A compliance path needs the app's public address first. */
export function toDeployableConfig(file: AppConfigFile, url: string | null = file.url): AppConfig {
	const config = toAppConfig(file, url);

	if (config.complianceUrl && isLocalAddress(config.complianceUrl)) {
		throw new CliError(
			'invalid_config',
			"compliance_url: Set url to your app's public https address first. Opencals can't reach your computer.",
			ExitCode.WrongUsage,
		);
	}

	return config;
}

/** A file with an app's live configuration. `toAppConfig` gives the same configuration back. */
export function toConfigFile(
	config: AppConfig,
	rest: Pick<AppConfigFile, 'clientId' | 'pulledVersion' | 'dev'>,
): AppConfigFile {
	return {
		...rest,
		name: config.name,
		description: config.description,
		url: config.appUrl,
		embedded: config.embedded,
		redirectUrls: config.redirectUrls.map((address) => shortenAddress(address, config.appUrl)),
		complianceUrl: config.complianceUrl && shortenAddress(config.complianceUrl, config.appUrl),
		accessModes: config.accessModes,
		permissions: config.requestedKeys,
		extensions: config.extensions ?? [],
	};
}

/** What is allowed in the file, but doesn't work as it is. */
export function configNotes(file: AppConfigFile): string[] {
	const isWaitingForUrl = file.complianceUrl && isPath(file.complianceUrl) && file.url && isLocalAddress(file.url);

	return [
		...(isWaitingForUrl
			? ["compliance_url: before you deploy, set url to your app's public https address. Opencals can't reach your computer."]
			: []),
		...(file.extensions.length > 0 && !file.embedded
			? ["extensions: the dashboard doesn't show them, and takes no new ones, while embedded is false."]
			: []),
	];
}

function withSize({ handle, target, title, path, size }: NonNullable<AppConfig['extensions']>[number]) {
	return { handle, target, title, path, ...(isActionTarget(target) && { size: size ?? 'default' }) };
}
