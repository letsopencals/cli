import { resolve } from 'node:path';
import { isRefusal } from '../../api/api-error';
import { createApp, type CreatedApp } from '../../api/developer-apps';
import { readIdentity, type Organization } from '../../api/developer-session';
import { unexpectedAnswer } from '../../api/response-reader';
import { DEFAULT_DEV, type AppConfigFile } from '../../app-config/config-file';
import { appCommand, CONFIG_OPTION, configFileName } from '../../app-config/config-store';
import { toAppConfig, toConfigFile } from '../../app-config/convert-config';
import { writeConfig } from '../../app-config/write-config';
import { openLoginSession, type ApiSession } from '../../apps/api-session';
import { withFileKeys } from '../../apps/explain-refusal';
import { CliError, StoppedError, UsageError } from '../../core/cli-error';
import { textOption, type Command, type CommandContext, type OptionValues } from '../../core/command';
import type { CommandResult, Output } from '../../core/output';
import { holdsSecret } from '../../core/secrets';
import { chooseDashboard } from '../../core/server';
import { untilInterrupted } from '../../login/until-interrupted';
import { bold, colored, dim } from '../../look/line';
import { deriveHandle, handleProblem } from '../../template/app-handle';
import { copyTemplate } from '../../template/copy-template';
import { ENV_FILE, OWNER_ONLY, writeEnvFile } from '../../template/env-file';
import { ProjectFolder } from '../../template/project-folder';

const LONGEST_NAME = 100;
const LOCAL_URL = 'http://localhost:3000';
const COMPLIANCE_PATH = '/api/compliance';
const HANDLES_TAKEN = new Set(['APP_HANDLE_TAKEN', 'handle_taken']);

/** What the template's pages, webhook and extensions need. */
const TEMPLATE_CONFIG: Omit<AppConfigFile, 'name' | 'clientId'> = {
	pulledVersion: null,
	description: null,
	url: LOCAL_URL,
	embedded: true,
	redirectUrls: [],
	// It needs a public https address, which the app doesn't have yet. Until then only the file has it.
	complianceUrl: null,
	accessModes: ['personal'],
	permissions: ['appointments.view'],
	extensions: [
		{
			handle: 'appointment-note',
			target: 'appointment.details.block',
			title: 'Booking note',
			path: '/extensions/appointment-note',
		},
		{
			handle: 'add-note',
			target: 'appointment.details.action',
			title: 'Add note',
			path: '/extensions/add-note',
		},
	],
	dev: DEFAULT_DEV,
};

interface NewProject {
	name: string;
	handle: string;
	/** As given, for the next steps. */
	dir: string;
	folder: ProjectFolder;
	configFile: string;
	organization: Organization;
	dashboardOrigin: string;
}

export const init: Command = {
	words: ['app', 'init'],
	summary: 'Start a new app: copy the template and create the app in your organization',
	positionals: [
		{ name: 'dir', summary: "The new or empty folder to use. Default: the app's handle", isOptional: true },
	],
	options: {
		name: { type: 'string', valueName: 'name', summary: "The app's name" },
		handle: {
			type: 'string',
			valueName: 'handle',
			summary: "The app's own name in addresses, which can't be changed later. Default: made from the name",
		},
		config: { ...CONFIG_OPTION, summary: 'Write opencals.app.<name>.toml instead of opencals.app.toml' },
		dashboard: { type: 'string', valueName: 'address', summary: 'The dashboard that belongs to --server' },
	},
	async run(context, options, [dir]) {
		const { server, environment, output, terminal } = context;
		const configFile = configFileName(textOption(options, 'config'));
		const dashboardOrigin = chooseDashboard(server, textOption(options, 'dashboard'), environment);
		if (options.name === undefined && !terminal.isInteractive) {
			throw new UsageError('A new app needs a name. Add --name <name>.');
		}

		const session = await openLoginSession(context, appCommand('init', configFile));
		const { organization } = await output.step({ doing: 'Checking your login' }, () => readIdentity(session.api));
		const name = readName(textOption(options, 'name') ?? (await terminal.ask('Name of the app')));
		const handle = readHandle(options, name);
		const folder = new ProjectFolder(resolve(dir ?? handle));
		await folder.assertNewOrEmpty(configFile);
		const project = { name, handle, dir: dir ?? handle, folder, configFile, organization, dashboardOrigin };

		const created = await output.step(
			{
				doing: `Creating ${name}`,
				plain: `Creating ${name} (${handle}) in ${organization.name}.`,
				done: `Created ${name} in ${organization.name}`,
			},
			() => untilInterrupted((stop) => createProject(project, session, context, stop)),
		);

		return resultOf(project, created);
	},
};

function readName(text: string): string {
	const name = text.trim();
	if (!name) throw new UsageError('A new app needs a name. Nothing was created.');
	if ([...name].length > LONGEST_NAME) throw new UsageError(`The name can have at most ${LONGEST_NAME} characters.`);
	if (holdsSecret(name)) throw new UsageError('The name holds a secret. Nothing was created.');

	return name;
}

function readHandle(options: OptionValues, name: string): string {
	const given = textOption(options, 'handle');
	const handle = given ?? deriveHandle(name);
	const problem = handleProblem(handle);
	if (!problem) return handle;

	throw new UsageError(
		given === undefined
			? `A handle can't be made from this name. Add --handle <handle>: a-z, 0-9 and hyphens, 3 to 40 characters.`
			: `--handle ${problem}.`,
	);
}

/**
 * An interrupt counts until the app is asked for. From then on this finishes: the answer has the only copy of the
 * app's secrets.
 */
async function createProject(
	project: NewProject,
	session: ApiSession,
	context: CommandContext,
	stop: AbortSignal,
): Promise<CreatedApp> {
	const { folder, handle } = project;
	const created = await undoOnFailure(folder, async () => {
		await copyTemplate(folder, handle);
		if (stop.aborted) throw new StoppedError('stopped', 'Stopped. Nothing was created.');

		return createTemplateApp(project, session, context.output);
	});

	try {
		await writeSettings(project, created, context);
	} catch (error) {
		throw appLeftBehind(project, created, error);
	}

	return created;
}

async function undoOnFailure<Result>(folder: ProjectFolder, task: () => Promise<Result>): Promise<Result> {
	try {
		return await task();
	} catch (error) {
		await folder.undo();
		throw error;
	}
}

async function createTemplateApp(
	{ name, handle, configFile }: NewProject,
	{ api }: ApiSession,
	output: Output,
): Promise<CreatedApp> {
	const config = toAppConfig({ ...TEMPLATE_CONFIG, name, clientId: '' });

	try {
		return await createApp(api, output, { handle, config });
	} catch (error) {
		throw explainFailedCreate(error, handle, configFile);
	}
}

function explainFailedCreate(error: unknown, handle: string, configFile: string): unknown {
	if (!(error instanceof CliError)) return error;

	if (!isRefusal(error)) {
		return new CliError(
			error.code,
			`${error.message}\nThe app may have been created all the same. Look for ${handle} on your organization's Apps page before you try again.`,
		);
	}
	if (HANDLES_TAKEN.has(error.code)) {
		return new CliError(error.code, `The handle ${handle} is taken. Choose another one with --handle. Nothing was created.`);
	}

	return withFileKeys(error, configFile);
}

async function writeSettings(
	{ folder, configFile, dashboardOrigin }: NewProject,
	{ app, clientSecret, webhookSecret }: CreatedApp,
	{ server, output }: CommandContext,
): Promise<void> {
	const { clientId, currentVersion, config } = app;
	if (!clientId) throw unexpectedAnswer();

	const settings = { clientId, clientSecret, webhookSecret, apiOrigin: server.origin, dashboardOrigin, appUrl: LOCAL_URL };
	await folder.write(ENV_FILE, writeEnvFile(settings, output), OWNER_ONLY);
	const file = toConfigFile(config, { clientId, pulledVersion: currentVersion, dev: DEFAULT_DEV });
	await folder.write(configFile, writeConfig({ ...file, complianceUrl: COMPLIANCE_PATH }));
}

function appLeftBehind({ handle, folder, configFile }: NewProject, { app }: CreatedApp, error: unknown): CliError {
	const reason = error instanceof Error ? error.message : String(error);

	return new CliError(
		'app_created_without_settings',
		[
			`The app ${handle} was created, but its settings couldn't be written: ${reason}`,
			`The project is in ${folder.path}. To finish it, run this there:`,
			`  ${appCommand(`link --client-id ${app.clientId}`, configFile)}`,
			`Then make a new client secret and a new webhook secret on the app's page in the dashboard, and put them in ${ENV_FILE}. .env.example describes each setting.`,
		].join('\n'),
	);
}

function resultOf(
	{ name, handle, dir, folder, configFile, organization }: NewProject,
	{ app }: CreatedApp,
): CommandResult {
	const steps = [
		...(folder.path === process.cwd() ? [] : [`cd ${/\s/.test(dir) ? `"${dir}"` : dir}`]),
		'npm install',
		appCommand('dev', configFile),
	];

	return {
		json: {
			status: 'created',
			app: { id: app.id, name, handle, clientId: app.clientId },
			organization,
			folder: folder.path,
			configFile,
		},
		lines: [
			`Created ${name} in ${organization.name}.`,
			'',
			`${configFile} has the app's settings. Commit it.`,
			`${ENV_FILE} has the app's secrets, for this computer only. Git ignores it.`,
			'',
			'Next:',
			...steps.map((step) => `  ${step}`),
		],
		view: [
			'',
			{
				title: `${name} is ready`,
				tone: 'green',
				content: [
					{
						rows: [
							[configFile, dim("The app's settings. Commit it.")],
							[ENV_FILE, dim("The app's secrets, for this computer only. Git ignores it.")],
						],
					},
					'',
					bold('Next steps'),
					{ rows: steps.map((step, index) => [`${index + 1}.`, colored('cyan', step)]) },
				],
			},
		],
	};
}
