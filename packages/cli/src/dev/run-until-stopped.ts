import type { Output } from '../core/output';
import { Program, type ProgramStart } from './program';

/** Ctrl+C, a closed terminal, a request to end, Ctrl+\ and, on Windows, Ctrl+Break. */
const INTERRUPTS: readonly NodeJS.Signals[] =
	process.platform === 'win32' ? ['SIGINT', 'SIGHUP', 'SIGBREAK'] : ['SIGINT', 'SIGHUP', 'SIGTERM', 'SIGQUIT'];

/** Under npx one Ctrl+C arrives twice, from the terminal and from npm. Nobody presses it again this fast. */
const SAME_INTERRUPT_MS = 500;

/** The programs of one `runUntilStopped`. */
export class RunningPrograms {
	/** Rejects as soon as one of them ends. */
	readonly failure: Promise<never>;

	private readonly programs: Program[] = [];
	private readonly stopping = new AbortController();
	private fail!: (reason: Error) => void;

	constructor() {
		this.failure = new Promise((_, reject) => (this.fail = reject));
	}

	/** Aborted when everything has to end, which is also the moment one program does. For requests, downloads and loops that would go on. */
	get stop(): AbortSignal {
		return this.stopping.signal;
	}

	start(start: ProgramStart): Program {
		this.stop.throwIfAborted();
		const program = new Program(start);
		this.programs.push(program);
		const stop = () => this.stopping.abort();
		void program.exited.then(stop, stop);
		void program.ended.then(this.fail);

		return program;
	}

	async stopAll(force: AbortSignal): Promise<void> {
		this.stopping.abort();
		await Promise.all(this.programs.map((program) => program.stop(force)));
	}

	readonly endNow = (): void => {
		for (const program of this.programs) program.endNow();
	};
}

/**
 * Runs `work`, which starts programs, and keeps them running after it is done. Resolves when the person stops it, and
 * rejects when `work` fails or one of the programs ends. Either way every program has ended by then, with everything
 * it had started.
 */
export async function runUntilStopped(
	output: Output,
	work: (programs: RunningPrograms) => Promise<void>,
): Promise<void> {
	const programs = new RunningPrograms();
	const interrupts = new Interrupts();
	// Also emitted after an error nobody caught, when nothing below runs anymore.
	process.on('exit', programs.endNow);
	let wasAsked = false;

	try {
		// Work that gives up because a program ended says nothing new: `failure` follows, with the program's last lines.
		const failedWork = work(programs).then(
			() => forever,
			(error) => (programs.stop.aborted ? forever : Promise.reject(error)),
		);
		await Promise.race([interrupts.first, programs.failure, failedWork]);
		wasAsked = true;
	} finally {
		const again = 'Stopping. Press Ctrl+C again to stop right away';
		const step = wasAsked ? { doing: again, plain: `${again}.`, done: 'Stopped' } : { doing: 'Stopping' };
		await output.step(step, () => programs.stopAll(interrupts.second));
		process.off('exit', programs.endNow);
		interrupts.ignore();
	}
}

const forever = new Promise<never>(() => undefined);

class Interrupts {
	readonly first: Promise<void>;

	private readonly again = new AbortController();
	private resolveFirst!: () => void;
	private firstAt: number | undefined;

	constructor() {
		this.first = new Promise((resolve) => (this.resolveFirst = resolve));
		for (const interrupt of INTERRUPTS) process.on(interrupt, this.receive);
	}

	/** Aborted by the second one. */
	get second(): AbortSignal {
		return this.again.signal;
	}

	ignore(): void {
		for (const interrupt of INTERRUPTS) process.off(interrupt, this.receive);
	}

	private readonly receive = (): void => {
		if (this.firstAt === undefined) {
			this.firstAt = performance.now();
			this.resolveFirst();
		} else if (performance.now() - this.firstAt > SAME_INTERRUPT_MS) {
			this.again.abort();
		}
	};
}
