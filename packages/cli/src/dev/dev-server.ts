import type { Output } from '../core/output';
import { childEnvironment } from '../credentials/child-environment';
import { untilPortAnswers } from './local-port';
import { labelled } from './program';
import type { RunningPrograms } from './run-until-stopped';
import { settlesWithin } from './settles-within';

const LABEL = 'dev';
/** The first start of a project can build a lot before it listens. */
const ANSWER_TIMEOUT_MS = 120_000;

export interface DevServerStart {
	/** `[dev].command`, for the shell. */
	command: string;
	port: number;
	folder: string;
	/** Set on top of the person's own environment, which goes along without the CLI's credentials. */
	settings: Readonly<Record<string, string>>;
	output: Output;
}

export interface DevServer {
	untilItAnswers(): Promise<void>;
}

/** Starts the project's own dev server. What it prints is shown with a label before every line. */
export function startDevServer(
	programs: RunningPrograms,
	{ command, port, folder, settings, output }: DevServerStart,
): DevServer {
	const program = programs.start({
		name: 'The dev server',
		label: LABEL,
		program: command,
		isShellCommand: true,
		folder,
		environment: { ...childEnvironment(), ...settings },
		onLine: (line) => output.message(labelled(LABEL, line)),
	});

	return {
		async untilItAnswers() {
			const hasAnswered = await settlesWithin(untilPortAnswers(port, programs.stop), ANSWER_TIMEOUT_MS);
			// The wait also ends when everything is being stopped, and then the work must not go on.
			programs.stop.throwIfAborted();
			if (hasAnswered) return;

			throw program.failure(
				'dev_server_not_answering',
				`runs, but nothing answers on port ${port} after ${ANSWER_TIMEOUT_MS / 1000} seconds. The port under [dev] in the app's file must be the one it listens on`,
			);
		},
	};
}
