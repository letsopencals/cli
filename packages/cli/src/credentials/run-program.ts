import { spawn } from 'node:child_process';
import { childEnvironment } from './child-environment';

/** Long enough to type a password when the system asks to unlock the keychain. */
const TIMEOUT_MS = 60_000;

export interface ProgramResult {
	/** Null when something stopped it. */
	exitCode: number | null;
	stdout: string;
	hasErrorText: boolean;
}

/** Runs a program without a shell. A secret goes in through `input`: other users can read arguments. */
export function runProgram(program: string, args: readonly string[], input = ''): Promise<ProgramResult> {
	return new Promise((resolve, reject) => {
		// Not spawn's own `timeout`: when the program doesn't exist, that one keeps the CLI running until it is over.
		const signal = AbortSignal.timeout(TIMEOUT_MS);
		const child = spawn(program, args, { env: childEnvironment(), stdio: 'pipe', signal });
		let stdout = '';
		let hasErrorText = false;

		child.stdout.setEncoding('utf8').on('data', (text: string) => (stdout += text));
		child.stderr.on('data', () => (hasErrorText = true));
		child.on('error', reject);
		child.on('close', (exitCode) => resolve({ exitCode, stdout, hasErrorText }));
		// The program may end without reading its input; its exit code says what happened.
		child.stdin.on('error', () => undefined);
		child.stdin.end(input);
	});
}
