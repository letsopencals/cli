import { listVersions, type DeveloperApp } from '../api/developer-apps';
import { appCommand } from '../app-config/config-store';
import type { Output } from '../core/output';
import type { ApiSession } from './api-session';

/**
 * Says so when the live settings are in no version. `app dev` leaves such settings, and written into the file they
 * would point the app at a closed tunnel. An app that has no versions at all gives no sign of that.
 * `fileName` is the file whose settings could replace them, when there is one.
 */
export async function warnAboutUnsavedSettings(
	{ api }: ApiSession,
	{ id, name }: DeveloperApp,
	fileName: string | null,
	output: Output,
): Promise<void> {
	const { versions } = await listVersions(api, id);
	if (versions.length === 0 || versions.some(({ isCurrent }) => isCurrent)) return;

	const lines = [
		`${name} runs settings that no version has, such as a tunnel address that app dev left. Check url before you use them.`,
		...(fileName ? [`To replace them with your file's settings, run ${appCommand('deploy', fileName)} instead.`] : []),
	];
	output.show([...lines, ''], [{ sign: 'warning', lines }, '']);
}
