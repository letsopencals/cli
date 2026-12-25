import type { Command } from '../core/command';
import { init } from './app/init';
import { link } from './app/link';
import { pull } from './app/pull';
import { validate } from './app/validate';
import { login } from './login';
import { logout } from './logout';
import { whoami } from './whoami';

/** Every command, in the order the help shows them. */
export const COMMANDS: readonly Command[] = [login, logout, whoami, init, link, pull, validate];
