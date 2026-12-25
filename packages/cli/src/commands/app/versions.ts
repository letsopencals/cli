import { listVersions, type AppVersion } from '../../api/developer-apps';
import { appCommand, CONFIG_OPTION, configFileName, readConfigText } from '../../app-config/config-store';
import { openSession, type ApiSession } from '../../apps/api-session';
import { appJson, findLinkedApp } from '../../apps/linked-app';
import { readLinkedClientId } from '../../apps/linked-client-id';
import { UsageError } from '../../core/cli-error';
import { columns } from '../../core/columns';
import { textOption, type Command, type OptionValues } from '../../core/command';

const DEFAULT_LIMIT = 20;
const HIGHEST_LIMIT = 1000;
const SOURCES: Readonly<Record<string, string>> = {
	dashboard: 'dashboard',
	cli: 'CLI',
	ci: 'CI',
	unrecorded: 'found live',
};

export const versions: Command = {
	words: ['app', 'versions'],
	summary: "List the versions of the app's configuration, newest first",
	options: {
		limit: { type: 'string', valueName: 'n', summary: `How many to list. Default: ${DEFAULT_LIMIT}` },
		config: CONFIG_OPTION,
	},
	async run(context, options) {
		const fileName = configFileName(textOption(options, 'config'));
		const limit = readLimit(options);
		const clientId = readLinkedClientId(await readConfigText(fileName), fileName);
		const session = await openSession(context);
		const app = await findLinkedApp(session, clientId, fileName);
		const { listed, hasMore } = await readVersions(session, app.id, limit);

		return {
			json: { app: appJson(app), versions: listed, hasMore },
			lines: [
				...describeVersions(listed, app.name, fileName),
				...(hasMore ? ['', 'There are older versions. To list more, add --limit <n>.'] : []),
			],
		};
	},
};

function readLimit(options: OptionValues): number {
	const text = textOption(options, 'limit');
	if (text === undefined) return DEFAULT_LIMIT;
	const limit = /^\d{1,4}$/.test(text) ? Number(text) : 0;
	if (limit < 1 || limit > HIGHEST_LIMIT) {
		throw new UsageError(`--limit must be a whole number from 1 to ${HIGHEST_LIMIT}.`);
	}

	return limit;
}

async function readVersions(
	{ api }: ApiSession,
	appId: string,
	limit: number,
): Promise<{ listed: AppVersion[]; hasMore: boolean }> {
	const read: AppVersion[] = [];
	let cursor: string | null = null;

	do {
		const page = await listVersions(api, appId, cursor ?? undefined);
		read.push(...page.versions);
		cursor = page.versions.length > 0 ? page.nextCursor : null;
	} while (cursor && read.length < limit);

	return { listed: read.slice(0, limit), hasMore: cursor !== null || read.length > limit };
}

function describeVersions(listed: readonly AppVersion[], appName: string, fileName: string): string[] {
	if (listed.length === 0) return [`${appName} has no versions yet. The first change makes one.`];
	const rows = listed.map((version) => [
		`${version.isCurrent ? '*' : ' '} ${version.number}`,
		version.createdAt.slice(0, 16).replace('T', ' '),
		describeAuthor(version),
		SOURCES[version.source] ?? version.source,
		describeReason(version),
	]);
	// The newest is the only one that can be live.
	const note = listed[0]?.isCurrent
		? '* is live now.'
		: `None is live now: ${appName} runs settings that no version has, such as the ones app dev left. ${appCommand('deploy', fileName)} makes a version with your file's settings.`;

	return [...columns([['  Version', 'Date (UTC)', 'Who', 'From', 'Message'], ...rows]), '', note];
}

function describeAuthor({ authorName, source }: AppVersion): string {
	if (authorName !== null) return authorName;

	return source === 'unrecorded' ? '-' : 'someone who has left';
}

function describeReason({ restoredFrom, message }: AppVersion): string {
	return [restoredFrom === null ? '' : `back to version ${restoredFrom}`, message ?? ''].filter(Boolean).join(': ');
}
