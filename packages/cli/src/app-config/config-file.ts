import type { AccessMode, AppExtension } from './app-config';

/** The version of the file's format. A newer one can hold sections this CLI doesn't know. */
export const FILE_SCHEMA = 1;

/** What `opencals app dev` runs. Opencals never gets it. */
export type DevSettings = {
	command: string;
	/** Null when `app dev` picks a free one each time. */
	port: number | null;
};

export const DEFAULT_DEV: DevSettings = { command: 'npm run dev', port: null };

/** The content of a configuration file that follows every rule. Addresses are as written: full, or a path. */
export interface AppConfigFile {
	clientId: string;
	/** The app's version when `link` or `pull` last wrote the file. */
	pulledVersion: number | null;
	name: string;
	description: string | null;
	url: string | null;
	embedded: boolean;
	redirectUrls: string[];
	complianceUrl: string | null;
	accessModes: AccessMode[];
	permissions: string[];
	extensions: AppExtension[];
	dev: DevSettings | null;
}
