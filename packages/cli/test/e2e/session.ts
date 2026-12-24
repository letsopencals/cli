import { afterEach, beforeEach } from 'vitest';
import { TestComputer } from '../support/cli-run';
import { FakeOpencals } from '../support/fake-opencals';

export interface TestSession {
	opencals: FakeOpencals;
	computer: TestComputer;
}

/** A fresh server and computer for every test of the file. */
export function useTestSession(): TestSession {
	const session = {} as TestSession;

	beforeEach(async () => {
		session.opencals = await FakeOpencals.start();
		session.computer = new TestComputer(session.opencals);
	});
	afterEach(async () => {
		session.computer.remove();
		await session.opencals.stop();
	});

	return session;
}
