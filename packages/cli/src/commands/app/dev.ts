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
import type { CommandResult, Output } from '../../core/output';
import { plainLine } from '../../core/plain-text';
import { chooseDashboard } from '../../core/server';
import { confirmCommand } from '../../dev/confirm-command';
import { startDevServer } from '../../dev/dev-server';
import { DevServerLog } from '../../dev/dev-server-log';
import { envFileNotes } from '../../dev/env-file-notes';
import { FileSaves } from '../../dev/file-saves';
import { LiveSettings } from '../../dev/live-settings';
import { assertPortFree, pickFreePort } from '../../dev/local-port';
import { openPublicAddress, readTunnelOption } from '../../dev/public-address';
import { runUntilStopped } from '../../dev/run-until-stopped';
import { dim } from '../../look/line';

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
		const app = await output.step(
			{ doing: `Checking your login and ${fileName}`, done: ({ name }) => `Checked ${fileName} for ${name}` },
			() => findLinkedApp(session, file.clientId, fileName),
		);
		if (setPort !== null) await assertPortFree(setPort, OTHER_PORT);
		const port = setPort ?? (await pickFreePort());
		if (!(await confirmCommand({ folder, command }, context, options))) {
			return { json: { status: 'not_started' }, lines: ['Nothing was started.'] };
		}
		output.warn(...(await envFileNotes(folder, file.clientId)));

		let settings: LiveSettings | undefined;
		const log = new DevServerLog(output);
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
					hasColor: output.hasColor,
					onLine: log.add,
				});
				await output.step({ doing: 'Starting the dev server', done: 'Started the dev server' }, () =>
					devServer.untilItAnswers(),
				);
				await output.step({ doing: "Waiting until the tunnel's address works" }, () => address.untilItIsConnected());

				const { api } = session;
				const live = new LiveSettings({ api, app, fileName, file, origin, output, stop: programs.stop });
				settings = live;
				const comparison = await output.step(
					{ doing: `Pointing ${app.name} at the tunnel`, done: `Pointed ${file.name} at the tunnel` },
					() => live.apply(file),
				);
				if (comparison) live.showChanges(comparison);
				showRunning(output, {
					name: live.appName,
					installAddress: app.handle && `${dashboard}/oauth/install/${encodeURIComponent(app.handle)}`,
					publicAddress: live.pointsAt ?? origin,
					localOrigin: `http://localhost:${port}`,
					fileName,
				});
				log.show();

				for await (const _ of saves.until(programs.stop)) await live.applySave();
			});
		} catch (error) {
			log.show();
			output.message(...explainEnd().map(dim));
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
			view: explainEnd().map(dim),
		};
	},
};

interface RunningApp {
	name: string;
	installAddress: string | null;
	publicAddress: string;
	localOrigin: string;
	fileName: string;
}

function showRunning(output: Output, { name, installAddress, publicAddress, localOrigin, fileName }: RunningApp): void {
	const localAddress = moveAddress(publicAddress, localOrigin);

	output.show(
		[
			`${name} runs at ${publicAddress}`,
			`On this computer: ${localAddress}`,
			...(installAddress ? [`Install it on a store: ${installAddress}`] : []),
			`${fileName} is applied each time you save it. Press Ctrl+C to stop.`,
		],
		[
			'',
			{
				title: `${name} is running`,
				tone: 'green',
				content: [
					{
						rows: [
							...(installAddress ? [[dim('Open or install'), installAddress]] : []),
							[dim('Tunnel'), publicAddress],
							[dim('This computer'), localAddress],
						],
					},
					'',
					dim(`Saving ${fileName} applies it. Ctrl+C stops.`),
				],
			},
			'',
		],
	);
}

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
