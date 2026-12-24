import { existsSync } from 'node:fs';

/** Fixed folders rather than PATH, which can point into the current project, for example under npx. */
const FOLDERS = ['/usr/bin', '/usr/local/bin', '/run/current-system/sw/bin'];

/** The full path of a program that not every Linux system has. */
export function findSystemProgram(name: string): string | undefined {
	return FOLDERS.map((folder) => `${folder}/${name}`).find((path) => existsSync(path));
}
