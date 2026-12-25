import { childEnvironment } from '../credentials/child-environment';
import { untilPortAnswers } from './local-port';
import type { RunningPrograms } from './run-until-stopped';
import { settlesWithin } from './settles-within';

const LABEL = 'dev';
/** The first start of a project can build a lot before it listens. */
const ANSWER_TIMEOUT_MS = 120_000;

const FIX_PORT = "The port under [dev] in the app's file must be the one it listens on";
const PORT_VARIABLE = process.platform === 'win32' ? '%PORT%' : '$PORT';
const FOLLOW_PORT = `The command under [dev] in the app's file must listen on the port in the PORT variable. When its tool takes the port as an option, add it, like vite --port ${PORT_VARIABLE}. When it can only use one port, set that as port under [dev]`;

export interface DevServerStart {
	/** `[dev].command`, for the shell. */
	command: string;
	port: number;
	/** The CLI chose the port, so the command has to follow PORT. */
	isPickedPort: boolean;
	folder: string;
	/** Set on top of the person's own environment, which goes along without the CLI's credentials. */
	settings: Readonly<Record<string, string>>;
	/** Whether what it prints is shown in color. Its output isn't a terminal, so it can't find that out. */
	hasColor: boolean;
	onLine(line: string): void;
}

export interface DevServer {
	untilItAnswers(): Promise<void>;
}

/** Starts the project's own dev server. `onLine` gets what it prints. */
export function startDevServer(
	programs: RunningPrograms,
	{ command, port, isPickedPort, folder, settings, hasColor, onLine }: DevServerStart,
): DevServer {
	const program = programs.start({
		name: 'The dev server',
		label: LABEL,
		program: command,
		isShellCommand: true,
		folder,
		environment: { ...(hasColor && { FORCE_COLOR: '1' }), ...childEnvironment(), ...settings },
		isShown: true,
		onLine,
	});

	return {
		async untilItAnswers() {
			const hasAnswered = await settlesWithin(untilPortAnswers(port, programs.stop), ANSWER_TIMEOUT_MS);
			// The wait also ends when everything is being stopped, and then the work must not go on.
			programs.stop.throwIfAborted();
			if (hasAnswered) return;

			throw program.failure(
				'dev_server_not_answering',
				`runs, but nothing answers on port ${port} after ${ANSWER_TIMEOUT_MS / 1000} seconds. ${isPickedPort ? FOLLOW_PORT : FIX_PORT}`,
			);
		},
	};
}
