import { Output } from '../../src/core/output';

/** An Output whose text a test can read. */
export class TestOutput extends Output {
	readonly printed: { text: string };

	constructor() {
		const printed = { text: '' };
		const stream = { write: (text: string) => (printed.text += text) };
		super(stream, stream, false);
		this.printed = printed;
	}

	get lines(): string[] {
		return this.printed.text.split('\n').slice(0, -1);
	}
}
