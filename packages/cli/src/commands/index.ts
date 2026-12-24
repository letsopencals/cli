import type { Command } from '../core/command';
import { login } from './login';
import { logout } from './logout';
import { whoami } from './whoami';

/** Every command, in the order the help shows them. */
export const COMMANDS: readonly Command[] = [login, logout, whoami];
