import { join } from 'node:path';
import type { AppConfigFile, DevSettings } from '../../app-config/config-file';
import { invalidConfig } from '../../app-config/config-problems';
import { CONFIG_OPTION, configFileName, readConfigText } from '../../app-config/config-store';
import { parseConfig } from '../../app-config/parse-config';
import { openLoginSession } from '../../apps/api-session';
import { appJson, findLinkedApp } from '../../apps/linked-app';
import { textOption, type Command } from '../../core/command';
import type { CommandResult } from '../../core/output';
import { plainLine } from '../../core/plain-text';
import { chooseDashboard } from '../../core/server';
import { confirmCommand } from '../../dev/confirm-command';
import { startDevServer } from '../../dev/dev-server';
import { envFileNotes } from '../../dev/env-file-notes';
import { FileSaves } from '../../dev/file-saves';
import { LiveSettings } from '../../dev/live-settings';
import { assertPortFree } from '../../dev/local-port';
import { openPublicAddress, readTunnelOption } from '../../dev/public-address';
import { runUntilStopped } from '../../dev/run-until-stopped';

export const dev: Command = {
	words: ['app', 'dev'],
	summary: 'Run the app on this computer, behind a tunnel, and point the app in Opencals at it',
	options: {
		config: CONFIG_OPTION,
		'tunnel-url': {
			type: 'string',
			valueName: 'address',
			summary: 'Use a tunnel you run yourself, by its https address',
		},
		dashboard: { type: 'string', valueName: 'address', summary: 'The dashboard that belongs to --server' },
	},
	async run(context, options): Promise<CommandResult> {
		const { server, environment, output } = context;
		const folder = process.cwd();
		const fileName = configFileName(textOption(options, 'config'));
		const ownTunnel = readTunnelOption(textOption(options, 'tunnel-url'));
		const dashboard = chooseDashboard(server, textOption(options, 'dashboard'), environment);

		const session = await openLoginSession(context, 'opencals app dev');
		// Before the first read, so that a save while everything starts isn't missed.
		const saves = await FileSaves.since(join(folder, fileName));
		const file = parseConfig(await readConfigText(fileName), fileName);
		const { command, port } = requireDev(file, fileName);
		const app = await findLinkedApp(session, file.clientId);
		await assertPortFree(port);
		if (!(await confirmCommand({ folder, command }, context, options))) {
			return { json: { status: 'not_started' }, lines: ['Nothing was started.'] };
		}
		output.message(...(await envFileNotes(folder, file.clientId)));

		let settings: LiveSettings | undefined;
		let origin: string | undefined;
		const explainEnd = () => endLines(app.name, settings?.mayPointHere ? origin : undefined);

		try {
			await runUntilStopped(output, async (programs) => {
				const address = await openPublicAddress(programs, { ownTunnel, port, environment, output });
				origin = address.origin;
				const devServer = startDevServer(programs, {
					command,
					port,
					folder,
					settings: {
						APP_BASE_URL: address.origin,
						OPENCALS_CLIENT_ID: file.clientId,
						OPENCALS_API_URL: server.origin,
						OPENCALS_DASHBOARD_URL: dashboard,
						PORT: String(port),
					},
					output,
				});
				await Promise.all([address.untilItIsConnected(), devServer.untilItAnswers()]);

				const { api } = session;
				settings = new LiveSettings({ api, app, fileName, file, origin, output, stop: programs.stop });
				await settings.apply(file);
				output.message(
					`${app.name} runs at ${address.origin}`,
					...(app.handle ? [`Install it on a store: ${dashboard}/oauth/install/${encodeURIComponent(app.handle)}`] : []),
					`${fileName} is applied each time you save it. Press Ctrl+C to stop.`,
				);

				for await (const _ of saves.until(programs.stop)) await settings.applySave();
			});
		} catch (error) {
			output.message(...explainEnd());
			throw error;
		}

		return {
			json: {
				status: 'stopped',
				app: appJson(app),
				configFile: fileName,
				pointsAt: settings?.mayPointHere ? (origin ?? null) : null,
			},
			lines: ['Stopped.', ...explainEnd()],
		};
	},
};

/** What is shown and agreed to must be exactly what runs. */
function requireDev({ dev }: AppConfigFile, fileName: string): DevSettings {
	if (!dev) {
		const message = 'is missing. It needs the command that starts your dev server and its port: command = "npm run dev", port = 3000';
		throw invalidConfig(fileName, [{ key: '[dev]', message }]);
	}
	if (plainLine(dev.command) !== dev.command) {
		throw invalidConfig(fileName, [{ key: 'dev.command', message: "holds characters that can't be shown" }]);
	}

	return dev;
}

function endLines(name: string, origin: string | undefined): string[] {
	return origin
		? [`${name} still points at ${origin} until the next opencals app dev or opencals app deploy. Until then it can't be opened.`]
		: [];
}
