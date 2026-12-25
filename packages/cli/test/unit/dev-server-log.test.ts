import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Output } from '../../src/core/output';
import { DevServerLog } from '../../src/dev/dev-server-log';
import { TestOutput } from '../support/test-output';

function richLog() {
	const printed = { text: '' };
	const terminal = { write: (text: string) => (printed.text += text) };
	const look = { isRich: true, hasColor: false, hasOldSigns: false };
	const log = new DevServerLog(new Output(terminal, terminal, false, { stdout: look, stderr: look }));

	return { log, printed };
}

describe('DevServerLog', () => {
	beforeEach(() => void vi.useFakeTimers());
	afterEach(() => void vi.useRealTimers());

	it('holds lines back until they are asked for, in their order', () => {
		const { log, printed } = richLog();
		log.add('first');
		log.add('second');
		expect(printed.text).toBe('');
		log.show();
		log.add('third');

		expect(printed.text).toBe('dev │ first\ndev │ second\ndev │ third\n');
	});

	it('shows them when starting takes long', () => {
		const { log, printed } = richLog();
		vi.advanceTimersByTime(60_000);
		log.add('compiling');
		vi.advanceTimersByTime(9_000);
		expect(printed.text).toBe('');
		vi.advanceTimersByTime(1_000);

		expect(printed.text).toBe('dev │ compiling\n');
	});

	it('holds nothing back where there are no loaders', () => {
		const output = new TestOutput();
		new DevServerLog(output).add('first');

		expect(output.printed.text).toBe('dev | first\n');
	});
});
