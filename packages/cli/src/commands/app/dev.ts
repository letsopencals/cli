import { join } from 'node:path';
import type { AppConfigFile, DevSettings } from '../../app-config/config-file';
import { moveAddress } from '../../app-config/addresses';
import { invalidConfig } from '../../app-config/config-problems';
import { appCommand, CONFIG_OPTION, configFileName, readConfigText } from '../../app-config/config-store';
import { parseConfig } from '../../app-config/parse-config';
import { openLoginSession } from '../../apps/api-session';
import { appJson, findLinkedApp } from '../../apps/linked-app';
import { textOption, type Command } from '../../core/command';
import { UsageError } from '../../core/cli-error';
import type { CommandResult } from '../../core/output';
import { plainLine } from '../../core/plain-text';
import { chooseDashboard } from '../../core/server';
import { confirmCommand } from '../../dev/confirm-command';
import { startDevServer } from '../../dev/dev-server';
import { envFileNotes } from '../../dev/env-file-notes';
import { FileSaves } from '../../dev/file-saves';
import { LiveSettings } from '../../dev/live-settings';
import { assertPortFree, pickFreePort } from '../../dev/local-port';
import { openPublicAddress, readTunnelOption } from '../../dev/public-address';
import { runUntilStopped } from '../../dev/run-until-stopped';

const OTHER_PORT =
	"Stop the program that uses it, set another port under [dev] in the app's file, or remove the port line there: then the CLI picks a free one.";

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

		const session = await openLoginSession(context, appCommand('dev', fileName));
		// Before the first read, so that a save while everything starts isn't missed.
		const saves = await FileSaves.since(join(folder, fileName));
		const file = parseConfig(await readConfigText(fileName), fileName);
		const { command, port: setPort } = requireDev(file, fileName);
		if (ownTunnel && setPort === null) throw tunnelWithoutPort(fileName);
		const app = await findLinkedApp(session, file.clientId, fileName);
		if (setPort !== null) await assertPortFree(setPort, OTHER_PORT);
		const port = setPort ?? (await pickFreePort());
		if (!(await confirmCommand({ folder, command }, context, options))) {
			return { json: { status: 'not_started' }, lines: ['Nothing was started.'] };
		}
		output.message(...(await envFileNotes(folder, file.clientId)));

		let settings: LiveSettings | undefined;
		const explainEnd = () => endLines(settings?.appName ?? app.name, settings?.pointsAt, fileName);

		try {
			await runUntilStopped(output, async (programs) => {
				const address = await openPublicAddress(programs, { ownTunnel, port, environment, output });
				const { origin } = address;
				// Again: the question and the download took their time, and the tunnel would show whatever is there now.
				await assertPortFree(
					port,
					setPort === null ? `Run ${appCommand('dev', fileName)} again: it picks another one.` : OTHER_PORT,
				);
				const devServer = startDevServer(programs, {
					command,
					port,
					isPickedPort: setPort === null,
					folder,
					settings: {
						APP_BASE_URL: origin,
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
				const publicAddress = settings.pointsAt ?? origin;
				output.message(
					`${settings.appName} runs at ${publicAddress}`,
					`On this computer: ${moveAddress(publicAddress, `http://localhost:${port}`)}`,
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
				app: appJson({ ...app, name: settings?.appName ?? app.name }),
				configFile: fileName,
				pointsAt: settings?.pointsAt ?? null,
			},
			lines: ['Stopped.', ...explainEnd()],
		};
	},
};

/** The person's own tunnel goes to one port, and a picked one is another each time. */
function tunnelWithoutPort(fileName: string): UsageError {
	return new UsageError(
		`--tunnel-url needs a fixed port. Set port under [dev] in ${fileName} to the one your tunnel goes to, like port = 3000.`,
	);
}

/** What is shown and agreed to must be exactly what runs. */
function requireDev({ dev }: AppConfigFile, fileName: string): DevSettings {
	if (!dev) {
		const message = 'is missing. It needs the command that starts your dev server: command = "npm run dev"';
		throw invalidConfig(fileName, [{ key: '[dev]', message }]);
	}
	if (plainLine(dev.command) !== dev.command) {
		throw invalidConfig(fileName, [{ key: 'dev.command', message: "holds characters that can't be shown" }]);
	}

	return dev;
}

function endLines(name: string, address: string | undefined, fileName: string): string[] {
	if (!address) return [];
	const [dev, deploy] = [appCommand('dev', fileName), appCommand('deploy', fileName)];

	return [`${name} still points at ${address} until the next ${dev} or ${deploy}. Until then it can't be opened.`];
}
