import type { ApiClient } from '../api/api-client';
import { ApiError } from '../api/api-error';
import { saveDevConfig, type DeveloperApp } from '../api/developer-apps';
import { moveAddress } from '../app-config/addresses';
import { FILE_SCHEMA, type AppConfigFile } from '../app-config/config-file';
import { appCommand, readConfigText } from '../app-config/config-store';
import { toDeployableConfig } from '../app-config/convert-config';
import { parseConfig } from '../app-config/parse-config';
import { withFileKeys } from '../apps/explain-refusal';
import { comparisonLines } from '../apps/show-comparison';
import { CliError } from '../core/cli-error';
import type { Output } from '../core/output';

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

	async apply(file: AppConfigFile): Promise<'applied' | 'unchanged'> {
		const { api, app, fileName, origin, output, stop } = this.start;
		const address = file.url ? moveAddress(file.url, origin) : origin;
		const config = toDeployableConfig(file, address);
		const wanted = JSON.stringify(config);
		if (wanted === this.applied) return 'unchanged';
		stop.throwIfAborted();

		const addressBefore = this.address;
		this.applied = undefined;
		this.address = address;
		try {
			const { comparison } = await saveDevConfig(api, app.id, { schema: FILE_SCHEMA, config }, stop);
			stop.throwIfAborted();
			this.applied = wanted;
			this.name = file.name;

			const { changes, leftAlone } = comparison;
			if (changes.length + leftAlone.length > 0) {
				// Without the number of stores, which can change while this runs.
				output.message(...comparisonLines(`${this.name}: changes to the live settings`, { changes, leftAlone }), '');
			}

			return 'applied';
		} catch (error) {
			if (error instanceof ApiError && error.status < 500) this.address = addressBefore;

			throw withFileKeys(error, fileName);
		}
	}

	/** Applies the file after a save. A problem with it is shown and changes nothing; only an ended login is thrown. */
	async applySave(): Promise<void> {
		const { fileName, output, stop } = this.start;

		try {
			const file = parseConfig(await readConfigText(fileName), fileName);
			this.assertSameApp(file);
			this.explainDevChange(file);
			const outcome = await this.apply(file);
			output.message(outcome === 'applied' ? `Applied ${fileName}.` : `${fileName} was saved. The app has its settings already.`);
		} catch (error) {
			stop.throwIfAborted();
			if (!(error instanceof CliError) || (error instanceof ApiError && error.status === 401)) throw error;

			output.message(...error.message.split('\n'), `This save wasn't applied. Save ${fileName} again to try once more.`);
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
		output.message(`A change under [dev] counts from the next ${appCommand('dev', fileName)}.`);
	}
}
