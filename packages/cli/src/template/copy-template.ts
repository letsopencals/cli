import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ProjectFolder } from './project-folder';

const TEMPLATE = fileURLToPath(new URL('../../template', import.meta.url));

/** npm leaves a .gitignore out of packages, so the template's has another name there. */
const RENAMED: Readonly<Record<string, string>> = { _gitignore: '.gitignore' };

/** The two places that name the app. `scripts/sync-template.mjs` checks that the template has them. */
const HANDLE_PLACES: Readonly<Record<string, { from: string; to: (handle: string) => string }>> = {
	'opencals.server.ts': {
		from: "export const APP_HANDLE = 'my-app';",
		to: (handle) => `export const APP_HANDLE = '${handle}';`,
	},
	'package.json': { from: '"name": "opencals-app-template"', to: (handle) => `"name": "${handle}"` },
};

export async function copyTemplate(project: ProjectFolder, handle: string): Promise<void> {
	const entries = await readdir(TEMPLATE, { recursive: true, withFileTypes: true });

	for (const entry of entries.filter((candidate) => candidate.isFile())) {
		// Node 20 before 20.12 has only `path`.
		const source = join(entry.parentPath ?? entry.path, entry.name);
		const name = relative(TEMPLATE, source).split(sep).join('/');
		const place = HANDLE_PLACES[name];
		const content = place
			? (await readFile(source, 'utf8')).replace(place.from, place.to(handle))
			: await readFile(source);
		await project.write(RENAMED[name] ?? name, content);
	}
}
