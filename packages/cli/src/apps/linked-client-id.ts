import { invalidConfig } from '../app-config/config-problems';
import { inspectConfig } from '../app-config/parse-config';

/** The app a file names, for commands that use nothing else of it. Its other problems don't matter to them. */
export function readLinkedClientId(text: string, fileName: string): string {
	const { clientId, problems } = inspectConfig(text, fileName);
	if (!clientId) throw invalidConfig(fileName, problems);

	return clientId;
}
