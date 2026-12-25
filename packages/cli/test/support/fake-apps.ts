import { createHash, randomBytes } from 'node:crypto';
import type { AppConfig } from '../../src/app-config/app-config';
import type { Answer, Login } from './fake-opencals';

export interface FakeApp {
	id: string;
	organizationId: string;
	name: string;
	handle: string;
	clientId: string;
	distribution: 'custom' | 'public';
	currentVersion: number | null;
	installCount: number;
	config: AppConfig;
}

const APP_LIMIT = 50;
const HANDLE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CONFIG_FIELDS = [
	'name',
	'description',
	'appUrl',
	'embedded',
	'redirectUrls',
	'complianceUrl',
	'accessModes',
	'requestedKeys',
	'extensions',
	'webhooks',
];
/** Some of the permissions, each with the ones it brings along. */
const PERMISSIONS: Readonly<Record<string, string[]>> = {
	'appointments.view': [],
	'appointments.edit': ['appointments.view'],
	'customers.view': [],
	'orders.view': [],
};

const refusal = (status: number, code: string, message: string, details: object = {}): Answer => ({
	status,
	body: { ...details, statusCode: status, code, message },
});
const APP_NOT_FOUND = refusal(404, 'APP_NOT_FOUND', 'App not found');
const WRONG_KIND = refusal(
	403,
	'developer_token_kind_not_allowed',
	'This kind of developer token is not allowed here',
);
const invalidFields = (errors: { property: string; messages: string[] }[]): Answer => ({
	status: 400,
	body: { message: 'Invalid input. Please check your form fields.', statusCode: 400, errors },
});

/** The organization's apps on the fake server: `/cli/apps` with the checks and answers of the real one. */
export class FakeApps {
	/** Newest first. */
	private readonly apps: FakeApp[] = [];

	/** `hide` remembers a secret that no command may print. */
	constructor(private readonly hide: (secret: string) => string) {}

	/** An app that is there already. */
	add({ config, ...app }: Partial<Omit<FakeApp, 'config'>> & { config?: Partial<AppConfig> } = {}): FakeApp {
		const name = app.name ?? config?.name ?? 'Meeting Notes';
		const added: FakeApp = {
			id: `app-${this.apps.length + 1}`,
			organizationId: 'organization-1',
			handle: name.toLowerCase().replaceAll(' ', '-'),
			clientId: `oc_client_${randomBytes(16).toString('hex')}`,
			distribution: 'custom',
			currentVersion: 12,
			installCount: 14,
			...app,
			name,
			config: {
				name,
				description: 'Notes on every booking',
				appUrl: 'https://my-app.example.com',
				embedded: true,
				redirectUrls: ['https://my-app.example.com/auth/callback'],
				complianceUrl: 'https://my-app.example.com/api/compliance',
				accessModes: ['store'],
				requestedKeys: ['appointments.view', 'customers.view'],
				extensions: null,
				webhooks: null,
				...config,
			},
		};
		this.apps.unshift(added);

		return added;
	}

	/** What a save in the dashboard does. */
	change(app: FakeApp, config: Partial<AppConfig>): void {
		Object.assign(app.config, config);
		app.name = app.config.name;
		app.currentVersion = (app.currentVersion ?? 0) + 1;
	}

	get all(): readonly FakeApp[] {
		return this.apps;
	}

	/** Undefined for a route that isn't one of these. */
	answer(route: string, body: string, login: Login): Answer | undefined {
		if (route === 'GET /cli/apps') {
			return login.kind === 'cli' ? { status: 200, body: { data: this.appsOf(login).map(summaryOf) } } : WRONG_KIND;
		}
		if (route === 'POST /cli/apps') return login.kind === 'cli' ? this.create(JSON.parse(body), login) : WRONG_KIND;

		const [, appId] = /^GET \/cli\/apps\/([^/]+)$/.exec(route) ?? [];

		return appId === undefined ? undefined : this.read(appId, login);
	}

	private appsOf({ organization }: Login): FakeApp[] {
		return this.apps.filter(({ organizationId }) => organizationId === organization.id);
	}

	private read(appId: string, login: Login): Answer {
		const app = this.appsOf(login).find(({ id }) => id === appId);
		const isAllowed = login.kind === 'cli' || login.appId === appId;

		return app && isAllowed ? { status: 200, body: detailOf(app) } : APP_NOT_FOUND;
	}

	private create({ handle, ...config }: AppConfig & { handle: string }, login: Login): Answer {
		const refused = refusalOf(config, handle);
		if (refused) return refused;
		if (login.organization.status !== 'active') {
			return refusal(409, 'ORGANIZATION_SUSPENDED', 'The organization is suspended');
		}
		if (this.appsOf(login).length >= APP_LIMIT) {
			const message = `An organization can have at most ${APP_LIMIT} apps`;

			return refusal(409, 'APP_LIMIT', message, { limit: APP_LIMIT });
		}
		if (this.apps.some((app) => app.handle === handle)) {
			return refusal(409, 'APP_HANDLE_TAKEN', 'Another app already uses this handle');
		}

		const keys = config.requestedKeys.flatMap((key) => [key, ...(PERMISSIONS[key] ?? [])]);
		const app = this.add({
			handle,
			organizationId: login.organization.id,
			currentVersion: 1,
			installCount: 0,
			config: {
				...config,
				requestedKeys: [...new Set(keys)].sort(),
				extensions: config.extensions?.map((extension) =>
					extension.target.endsWith('.action') ? { ...extension, size: extension.size ?? 'default' } : extension,
				) ?? null,
			},
		});

		return {
			status: 201,
			body: {
				app: detailOf(app),
				clientSecret: this.hide(`oc_secret_${randomBytes(32).toString('base64url')}`),
				webhookSecret: this.hide(`whsec_${randomBytes(32).toString('base64url')}`),
			},
		};
	}
}

/** The first rule a new app's configuration breaks. */
function refusalOf(config: AppConfig, handle: string): Answer | undefined {
	const unknown = Object.keys(config).filter((field) => !CONFIG_FIELDS.includes(field));
	if (unknown.length > 0) {
		return invalidFields(unknown.map((property) => ({ property, messages: [`${property} is an unknown field`] })));
	}
	if (!HANDLE.test(handle)) {
		const messages = ['Handle must be kebab-case (a-z, 0-9 and single hyphens)'];

		return invalidFields([{ property: 'handle', messages }]);
	}
	if (config.complianceUrl && !config.complianceUrl.startsWith('https://')) {
		return invalidFields([{ property: 'complianceUrl', messages: ['Compliance url must be a URL address'] }]);
	}
	if (config.webhooks) {
		return refusal(400, 'webhooks_not_supported', 'Webhooks cannot be declared in the configuration yet');
	}
	const unknownKeys = config.requestedKeys.filter((key) => !(key in PERMISSIONS));
	if (unknownKeys.length > 0) {
		return refusal(400, 'UNKNOWN_PERMISSION', 'Unknown permission keys', { keys: unknownKeys });
	}

	return undefined;
}

function summaryOf({ id, name, handle, clientId, currentVersion }: FakeApp) {
	return { id, name, handle, clientId, currentVersion };
}

function detailOf(app: FakeApp) {
	const { distribution, installCount, config } = app;
	const fingerprint = createHash('sha256').update(JSON.stringify(config)).digest('hex');

	return { ...summaryOf(app), distribution, fingerprint, installCount, config, addedLater: 'an older CLI ignores this' };
}
