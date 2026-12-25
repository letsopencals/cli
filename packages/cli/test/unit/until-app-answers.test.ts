import { describe, expect, it } from 'vitest';
import { Output } from '../../src/core/output';
import { untilAppAnswers } from '../../src/dev/until-app-answers';

const never = new Promise<never>(() => undefined);

describe('untilAppAnswers', () => {
	function start(answers: Promise<void>, connected: Promise<void>) {
		const terminal = { text: '', write: (text: string) => (terminal.text += text) };
		const look = { isRich: true, hasColor: false, hasOldSigns: false };
		const output = new Output(terminal, terminal, false, { stdout: look, stderr: look });
		const waiting = untilAppAnswers({ untilItAnswers: () => answers }, { untilItIsConnected: () => connected }, output);

		return { terminal, waiting, output };
	}

	it('tells that the tunnel failed while the dev server still starts, and blames only the tunnel', async () => {
		const failure = new Error("The tunnel didn't connect");
		const { terminal, waiting, output } = start(never, Promise.reject(failure));

		await expect(waiting).rejects.toBe(failure);
		output.result({ json: {}, lines: [] });
		expect(terminal.text).not.toContain('✖');
	});

	it('has a step for each, one after the other', async () => {
		let connect!: () => void;
		const { terminal, waiting } = start(Promise.resolve(), new Promise((resolve) => (connect = resolve)));
		await new Promise(setImmediate);
		expect(terminal.text).toMatch(/✔ Started the dev server\n.*Waiting until the tunnel's address works…$/s);
		connect();

		await waiting;
	});

	// Vitest fails on a rejection that nobody handles.
	it('leaves no error behind when the tunnel fails after the dev server did', async () => {
		let fail!: (reason: Error) => void;
		const failure = new Error('The dev server ended');
		const { waiting } = start(Promise.reject(failure), new Promise((_, reject) => (fail = reject)));

		await expect(waiting).rejects.toBe(failure);
		fail(new Error("The tunnel didn't connect"));
		await new Promise(setImmediate);
	});
});
