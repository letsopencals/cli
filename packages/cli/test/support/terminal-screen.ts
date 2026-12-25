import { setTimeout as wait } from 'node:timers/promises';
import xterm from '@xterm/headless';
import type { CliRun } from './cli-run';

/** What a person sees after everything that was printed, with what scrolled away above it. */
export async function screenOf(printed: string, columns: number, rows = 40): Promise<string> {
	const terminal = new xterm.Terminal({ cols: columns, rows, scrollback: 1000, allowProposedApi: true });
	await new Promise<void>((resolve) => terminal.write(printed, resolve));
	const { active } = terminal.buffer;
	const lines = Array.from({ length: active.length }, (_, row) => active.getLine(row)?.translateToString(true) ?? '');

	return lines.join('\n').trimEnd();
}

export async function untilScreen(run: CliRun, columns: number, pattern: RegExp, rows?: number): Promise<string> {
	const giveUpAt = Date.now() + 10_000;
	let screen = '';
	while (Date.now() < giveUpAt) {
		screen = await screenOf(run.stdout, columns, rows);
		if (pattern.test(screen)) return screen;
		await wait(20);
	}

	throw new Error(`Waited for ${pattern}, the screen shows:\n${screen}`);
}
