import type { ApiClient } from '../api/api-client';
import { ApiError } from '../api/api-error';
import { saveDevConfig, type AppConfigComparison, type DeveloperApp } from '../api/developer-apps';
import type { AppConfigChange } from '../app-config/app-config';
import { moveAddress } from '../app-config/addresses';
import { FILE_SCHEMA, type AppConfigFile } from '../app-config/config-file';
import { appCommand, readConfigText } from '../app-config/config-store';
import { toDeployableConfig } from '../app-config/convert-config';
import { parseConfig } from '../app-config/parse-config';
import { withFileKeys } from '../apps/explain-refusal';
import { changesView, comparisonLines, comparisonView, leftAloneView } from '../apps/show-comparison';
import { CliError } from '../core/cli-error';
import type { Output } from '../core/output';
import { dim, type Line } from '../look/line';

export interface LiveSettingsStart {
	api: ApiClient;
	app: DeveloperApp;
	fileName: string;
	/** The file as it was when the programs were started. */
	file: AppConfigFile;
	/** Where the app is reached while it runs here. */
	origin: string;
	output: Output;
	stop: AbortSignal;
}

/** Keeps an app's live settings equal to its file, with the origin of this run in the file's `url`. */
export class LiveSettings {
	/** Undefined while it isn't known what the app has. */
	private applied: string | undefined;
	private shownDev: string;
	private address: string | undefined;
	private name: string;

	constructor(private readonly start: LiveSettingsStart) {
		this.shownDev = JSON.stringify(start.file.dev);
		this.name = start.app.name;
	}

	/** The address of this run that the app has now, if any. An answer that got lost counts too. */
	get pointsAt(): string | undefined {
		return this.address;
	}

	/** What the app is called now: a save can rename it. */
	get appName(): string {
		return this.name;
	}

	/** What it changed, or null when the app has all of it already. */
	async apply(file: AppConfigFile): Promise<AppConfigComparison | null> {
		const { api, app, fileName, origin, stop } = this.start;
		const address = file.url ? moveAddress(file.url, origin) : origin;
		const config = toDeployableConfig(file, address);
		const wanted = JSON.stringify(config);
		if (wanted === this.applied) return null;
		stop.throwIfAborted();

		const addressBefore = this.address;
		this.applied = undefined;
		this.address = address;
		try {
			const { comparison } = await saveDevConfig(api, app.id, { schema: FILE_SCHEMA, config }, stop);
			stop.throwIfAborted();
			this.applied = wanted;
			this.name = file.name;

			return comparison;
		} catch (error) {
			if (error instanceof ApiError && error.status < 500) this.address = addressBefore;

			throw withFileKeys(error, fileName);
		}
	}

	/**
	 * Without the number of stores, which can change while this runs. A terminal doesn't list the addresses that only
	 * follow the tunnel: that is the same with every start.
	 */
	showChanges(comparison: AppConfigComparison): void {
		const { origin, output } = this.start;
		const { changes, leftAlone } = comparison;
		const own = withoutTunnelMoves(changes, origin);
		const isViewed = own.length + leftAlone.length > 0;

		output.show(
			this.changeLines(comparison),
			isViewed ? comparisonView(this.changesHeading, { changes: own, leftAlone }) : [],
		);
	}

	private changeLines({ changes, leftAlone }: AppConfigComparison): Line[] {
		if (changes.length + leftAlone.length === 0) return [];

		return [...comparisonLines(this.changesHeading, { changes, leftAlone }), ''];
	}

	private get changesHeading(): string {
		return `${this.name}: changes to the live settings`;
	}

	/** Applies the file after a save. A problem with it is shown and changes nothing; only an ended login is thrown. */
	async applySave(): Promise<void> {
		const { fileName, output, stop } = this.start;

		try {
			const file = parseConfig(await readConfigText(fileName), fileName);
			this.assertSameApp(file);
			this.explainDevChange(file);
			const comparison = await this.apply(file);
			if (!comparison) return output.message(`${fileName} was saved. The app has its settings already.`);

			output.show(
				[...this.changeLines(comparison), `Applied ${fileName}.`],
				[
					'',
					{ sign: 'done', lines: [`Applied ${fileName}`] },
					...changesView(comparison.changes),
					...leftAloneView(comparison.leftAlone),
					'',
				],
			);
		} catch (error) {
			stop.throwIfAborted();
			if (!(error instanceof CliError) || (error instanceof ApiError && error.status === 401)) throw error;

			const again = `This save wasn't applied. Save ${fileName} again to try once more.`;
			const lines = error.message.split('\n');
			output.show([...lines, again], ['', { sign: 'failed', lines: [...lines, dim(again)] }, '']);
		}
	}

	private assertSameApp({ clientId }: AppConfigFile): void {
		if (clientId === this.start.file.clientId) return;

		throw new CliError(
			'other_app',
			`client_id names another app now. Stop, and run ${appCommand('dev', this.start.fileName)} again to work on that one.`,
		);
	}

	private explainDevChange({ dev }: AppConfigFile): void {
		const changed = JSON.stringify(dev);
		if (changed === this.shownDev) return;

		this.shownDev = changed;
		const { fileName, output } = this.start;
		output.warn(`A change under [dev] counts from the next ${appCommand('dev', fileName)}.`);
	}
}

/**
 * Without the addresses that are the same page at another origin: a new tunnel, or the app's own address that the tunnel
 * stands in for. An added address stands in for one removed address only, so any other removed one stays.
 */
function withoutTunnelMoves(changes: readonly AppConfigChange[], origin: string): AppConfigChange[] {
	const isMove = (before: unknown, after: unknown) =>
		typeof before === 'string' && URL.canParse(before) && moveAddress(before, origin) === after;
	const left = changes.filter(
		({ field, before, after }) => !((field === 'appUrl' || field === 'complianceUrl') && isMove(before, after)),
	);

	for (const added of changes.filter(({ field, kind }) => field === 'redirectUrls' && kind === 'added')) {
		const removed = left.find(
			({ field, kind, key }) => field === 'redirectUrls' && kind === 'removed' && isMove(key, added.key),
		);
		if (removed) for (const change of [added, removed]) left.splice(left.indexOf(change), 1);
	}

	return left;
}
