import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { setTimeout as wait } from 'node:timers/promises';
import { CliError, ExitCode } from '../core/cli-error';
import { labelled } from '../core/output';
import { dim } from '../look/line';
import { processTree, treeOptions, type ProcessTree } from './process-tree';
import { settlesWithin } from './settles-within';

const LAST_LINES = 10;
/** What a program printed just before it ended can arrive after the news that it did. */
const LAST_OUTPUT_WAIT_MS = 500;
const POLITE_WAIT_MS = 5_000;
const FORCED_WAIT_MS = 2_000;
const CHECK_EVERY_MS = 25;

export interface ProgramStart {
	/** Starts a sentence: "The dev server". */
	name: string;
	/** Stands before each line the program printed, so that nobody takes it for a line of the CLI. */
	label: string;
	/** A path, or a whole command line with `isShellCommand`. */
	program: string;
	args?: readonly string[];
	isShellCommand?: boolean;
	folder: string;
	environment: NodeJS.ProcessEnv;
	/** Added when the program ends or fails by itself. */
	advice?: string;
	/** The person sees every line anyway, so a box with the failure doesn't have to repeat the last ones. */
	isShown?: boolean;
	onLine(line: string): void;
}

/** A program that runs next to the CLI until either of them ends. */
export class Program {
	/** Settles the moment it ends, or can't be started. */
	readonly exited: Promise<[exitCode: number | null, signal: string | null]>;
	/** What to tell the person about its end, once its last output was read. */
	readonly ended: Promise<CliError>;

	private readonly child: ChildProcess;
	private readonly tree: ProcessTree | undefined;
	private readonly lastLines: string[] = [];

	constructor(private readonly start: ProgramStart) {
		try {
			this.child = spawn(start.program, start.args ?? [], {
				...treeOptions(process.platform),
				cwd: start.folder,
				env: start.environment,
				shell: start.isShellCommand ?? false,
				// Input that stays open and empty: many watchers stop as soon as theirs ends.
				stdio: 'pipe',
			});
		} catch (error) {
			// Some reasons, such as a file for another kind of computer, are thrown. The others are emitted.
			throw this.notStarted(error);
		}
		this.exited = once(this.child, 'exit') as typeof this.exited;
		this.ended = this.untilEnded();

		const { child } = this;
		const hasEnded = () => child.exitCode !== null || child.signalCode !== null;
		this.tree = child.pid === undefined ? undefined : processTree(process.platform, child.pid, hasEnded);

		for (const stream of [child.stdout, child.stderr]) {
			if (stream) createInterface({ input: stream, crlfDelay: Infinity }).on('line', (line) => this.keep(line));
		}
	}

	/** A failure of this program with its last lines and the advice that goes with it. */
	failure(code: string, sentence: string): CliError {
		const { name, label, advice, isShown } = this.start;
		const printed = this.lastLines.map((line) => labelled(label, line));
		const headline = `${name} ${sentence}.`;
		const shownLines = isShown ? [] : ['', ...printed.map((line) => dim(line))];

		return new CliError(
			code,
			[
				`${headline} ${printed.length > 0 ? 'The last lines it printed:' : 'It printed nothing.'}`,
				...printed,
				...(advice ? [advice] : []),
			].join('\n'),
			ExitCode.Failed,
			{ title: 'Error', content: [headline, ...(printed.length > 0 ? shownLines : []), ...(advice ? ['', advice] : [])] },
		);
	}

	/** Ends the program and all it started: asks first, then by force after a few seconds or when `force` is aborted. */
	async stop(force: AbortSignal): Promise<void> {
		this.tree?.askToEnd();
		if (!(await this.isGoneWithin(POLITE_WAIT_MS, force))) {
			this.tree?.endNow();
			await this.isGoneWithin(FORCED_WAIT_MS);
		}

		// Something that left the tree on purpose can still hold these. The CLI doesn't wait for it.
		for (const stream of this.child.stdio) stream?.destroy();
		this.child.unref();
	}

	/** Without waiting, for when the CLI itself is ending. */
	endNow(): void {
		this.tree?.endNow();
	}

	private async untilEnded(): Promise<CliError> {
		const closed = new Promise((resolve) => this.child.once('close', resolve));

		try {
			const [exitCode, signal] = await this.exited;
			await settlesWithin(closed, LAST_OUTPUT_WAIT_MS);

			return this.failure('program_ended', `ended with ${signal ?? `exit code ${exitCode}`}`);
		} catch (error) {
			return this.notStarted(error);
		}
	}

	private notStarted(error: unknown): CliError {
		const reason = error instanceof Error && 'code' in error ? error.code : error;

		return this.failure('program_not_started', `couldn't be started (${reason})`);
	}

	private keep(line: string): void {
		if (line.trim()) this.lastLines.push(line);
		if (this.lastLines.length > LAST_LINES) this.lastLines.shift();

		this.start.onLine(line);
	}

	private async isGoneWithin(milliseconds: number, giveUp?: AbortSignal): Promise<boolean> {
		const giveUpAt = performance.now() + milliseconds;

		while (this.tree && !this.tree.isGone()) {
			if (giveUp?.aborted || performance.now() > giveUpAt) return false;
			await wait(CHECK_EVERY_MS);
		}

		return true;
	}
}
