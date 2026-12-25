import type { Command } from '../core/command';
import { deploy } from './app/deploy';
import { dev } from './app/dev';
import { diff } from './app/diff';
import { init } from './app/init';
import { link } from './app/link';
import { pull } from './app/pull';
import { rollback } from './app/rollback';
import { validate } from './app/validate';
import { versions } from './app/versions';
import { login } from './login';
import { logout } from './logout';
import { whoami } from './whoami';

/** Every command, in the order the help shows them. */
export const COMMANDS: readonly Command[] = [
	login,
	logout,
	whoami,
	init,
	link,
	pull,
	validate,
	dev,
	diff,
	deploy,
	versions,
	rollback,
];
