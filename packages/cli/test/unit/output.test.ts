import { describe, expect, it } from 'vitest';
import { CliError } from '../../src/core/cli-error';
import { Output } from '../../src/core/output';

function capture(isJson: boolean) {
	const printed = { stdout: '', stderr: '' };
	const stream = (name: keyof typeof printed) => ({ write: (text: string) => (printed[name] += text) });

	return { printed, output: new Output(stream('stdout'), stream('stderr'), isJson) };
}

const TOKEN = `odc_${'x'.repeat(43)}`;

describe('Output', () => {
	it('never prints a token or a hidden value, also when escape codes split it', () => {
		const { printed, output } = capture(false);
		output.hide('the-verifier');
		output.message(`a ${TOKEN} b the-verifier`, `${TOKEN.slice(0, 10)}\u001b[0m${TOKEN.slice(10)}`);

		expect(printed.stderr).toBe('a [hidden] b [hidden]\n[hidden]\n');
	});

	it('takes the colors of the text away and adds its own, only where there are colors', () => {
		const printed = (hasColor: boolean) => {
			let text = '';
			const stream = { write: (part: string) => (text += part) };
			const look = { isRich: false, hasColor, hasOldSigns: false };
			new Output(stream, stream, false, { stdout: look, stderr: look }).message({ text: 'gone \u001b[31m', color: 'red' }, 'plain');

			return text;
		};

		expect(printed(true)).toBe('\u001b[31mgone \u001b[39m\nplain\n');
		expect(printed(false)).toBe('gone \nplain\n');
	});

	it('cleans names and values in JSON', () => {
		const { printed, output } = capture(true);
		output.result({
			json: { [`key ${TOKEN}`]: ['\u001b[31mred', { token: TOKEN }, 1, null, true] },
			lines: ['text'],
		});

		expect(JSON.parse(printed.stdout)).toEqual({ 'key [hidden]': ['red', { token: '[hidden]' }, 1, null, true] });
		expect(printed.stderr).toBe('');
	});

	it('prints an error for people on stderr, and with --json also as the document', () => {
		const error = new CliError('some_code', 'Something failed.\nTry again.');
		const forPeople = capture(false);
		const forScripts = capture(true);
		forPeople.output.error(error);
		forScripts.output.error(error);

		expect(forPeople.printed).toEqual({ stdout: '', stderr: 'Something failed.\nTry again.\n' });
		expect(JSON.parse(forScripts.printed.stdout)).toEqual({
			error: { code: 'some_code', message: 'Something failed.\nTry again.' },
		});
	});
});
