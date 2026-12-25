import { listVersions, type DeveloperApp } from '../api/developer-apps';
import type { Output } from '../core/output';
import type { ApiSession } from './api-session';

/**
 * Says so when the live settings are in no version. `app dev` leaves such settings, and written into the file they
 * would point the app at a closed tunnel. An app that has no versions at all gives no sign of that.
 */
export async function warnAboutUnsavedSettings(
	{ api }: ApiSession,
	{ id, name }: DeveloperApp,
	hasFile: boolean,
	output: Output,
): Promise<void> {
	const { versions } = await listVersions(api, id);
	if (versions.length === 0 || versions.some(({ isCurrent }) => isCurrent)) return;

	output.message(
		`${name} runs settings that no version has, such as a tunnel address that opencals app dev left. Check url before you use them.`,
		...(hasFile ? ["To replace them with your file's settings, run opencals app deploy instead."] : []),
		'',
	);
}
