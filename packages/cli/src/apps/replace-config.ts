import type { DeveloperApp } from '../api/developer-apps';
import { unexpectedAnswer } from '../api/response-reader';
import type { AppConfigChange } from '../app-config/app-config';
import { compareConfigs } from '../app-config/compare-configs';
import { DEFAULT_DEV, type AppConfigFile } from '../app-config/config-file';
import { problemLines, problemView } from '../app-config/config-problems';
import { writeConfigText } from '../app-config/config-store';
import { toAppConfig, toConfigFile } from '../app-config/convert-config';
import type { InspectedConfig } from '../app-config/parse-config';
import { withPulledVersion, writeConfig } from '../app-config/write-config';
import { CliError, ExitCode } from '../core/cli-error';
import type { CommandContext } from '../core/command';
import type { Output } from '../core/output';
import type { Terminal } from '../core/terminal';
import { bold } from '../look/line';
import { comparisonLines, comparisonView } from './show-comparison';

/** The file that is there now. */
export interface ExistingConfig {
	text: string;
	inspected: InspectedConfig;
}

export interface ReplacedConfig {
	/** `kept`: the person said no. `up_to_date`: the file already had everything. */
	status: 'written' | 'kept' | 'up_to_date';
	changes: AppConfigChange[];
}

/**
 * Writes an app's live configuration into the file. An existing one is replaced only after its difference was shown and
 * agreed to. Its `[dev]` stays when it can be read. When nothing but the version differs, only the version is written.
 */
export async function replaceConfig(
	fileName: string,
	existing: ExistingConfig | null,
	app: DeveloperApp,
	context: CommandContext,
): Promise<ReplacedConfig> {
	const { clientId, currentVersion, config, name } = app;
	if (!clientId) throw unexpectedAnswer();
	if (config.webhooks) {
		throw new CliError(
			'webhooks_not_supported',
			`${name} declares webhooks, and this version of the CLI can't write those into the file. Update it with: npm install -g @opencals/cli@latest`,
		);
	}

	const dev = existing ? existing.inspected.dev : DEFAULT_DEV;
	const file = toConfigFile(config, { clientId, pulledVersion: currentVersion, dev: dev ?? null });
	const write = (text: string) => writeConfigText(process.cwd(), fileName, text);
	if (!existing) {
		await write(writeConfig(file));

		return { status: 'written', changes: [] };
	}

	const before = existing.inspected.file;
	const changes = before ? compareConfigs(toAppConfig(before), config) : [];
	if (before && changes.length === 0 && before.clientId === clientId) {
		if (currentVersion === null || before.pulledVersion === currentVersion) return { status: 'up_to_date', changes };
		const text = withPulledVersion(existing.text, { ...before, pulledVersion: currentVersion }, fileName);
		if (text) {
			await write(text);

			return { status: 'written', changes };
		}
	}

	showDifference(context.output, fileName, existing, file, changes, app);
	const isAgreed = await confirmReplacing(fileName, Boolean(dev), context.terminal);
	if (isAgreed) await write(writeConfig(file));

	return { status: isAgreed ? 'written' : 'kept', changes };
}

function showDifference(
	output: Output,
	fileName: string,
	{ inspected }: ExistingConfig,
	{ clientId }: AppConfigFile,
	changes: AppConfigChange[],
	{ name, currentVersion }: DeveloperApp,
): void {
	const version = currentVersion === null ? '' : `, version ${currentVersion}`;
	const heading = `${fileName} → the live settings of ${name}${version}`;
	const problems = "The file has problems, so the difference can't be shown:";
	const isOtherApp = inspected.clientId !== null && inspected.clientId !== clientId;
	const warnings = [
		...(isOtherApp ? [`The file is linked to another app now: ${inspected.clientId}.`] : []),
		...(inspected.dev === undefined
			? ["The [dev] table can't be read, so it will be lost. Write down its settings to add them again."]
			: []),
	];

	output.show(
		[
			...(inspected.file
				? comparisonLines(heading, { changes })
				: [heading, '', problems, ...problemLines(inspected.problems)]),
			...warnings.flatMap((warning) => ['', warning]),
			'',
		],
		[
			...(inspected.file
				? comparisonView(heading, { changes })
				: ['', bold(heading), '', { sign: 'warning' as const, lines: [problems] }, ...problemView(inspected.problems)]),
			...warnings.map((warning) => ({ sign: 'warning' as const, lines: [warning] })),
			'',
		],
	);
}

async function confirmReplacing(
	fileName: string,
	keepsDev: boolean,
	terminal: Terminal,
): Promise<boolean> {
	if (!terminal.isInteractive) {
		throw new CliError(
			'confirmation_needed',
			`Replacing ${fileName} needs a yes, and there is no terminal to ask in. The file was not changed. Run this command in a terminal.`,
			ExitCode.NeedsConfirmation,
		);
	}

	return terminal.confirm(`Replace ${fileName}? Its comments are lost${keepsDev ? ', and [dev] stays' : ''}.`);
}
