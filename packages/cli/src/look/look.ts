/** How text is shown on one stream. */
export interface Look {
	/** Loaders, boxes and lists to move through. Everywhere else the text stays plain, for scripts, logs and agents. */
	isRich: boolean;
	hasColor: boolean;
	/** The console can't show every sign. */
	hasOldSigns: boolean;
}

export const PLAIN_LOOK: Look = { isRich: false, hasColor: false, hasOldSigns: false };

export function lookOf(
	stream: { isTTY?: boolean },
	environment: NodeJS.ProcessEnv,
	platform: NodeJS.Platform,
	isJson: boolean,
): Look {
	const { NO_COLOR, FORCE_COLOR, TERM } = environment;
	const isRich = Boolean(stream.isTTY) && !isJson && !isCi(environment) && canMoveCursor(TERM, platform);
	const isRefused = FORCE_COLOR === '0' || FORCE_COLOR === 'false';

	return {
		isRich,
		hasColor: !NO_COLOR && !isJson && !isRefused && (isRich || Boolean(FORCE_COLOR)),
		hasOldSigns: isRich && hasOldFont(environment, platform),
	};
}

function isCi({ CI }: NodeJS.ProcessEnv): boolean {
	return Boolean(CI) && CI !== 'false' && CI !== '0';
}

/** Windows says nothing about its consoles, and all that Node 20 runs in can. */
function canMoveCursor(term: string | undefined, platform: NodeJS.Platform): boolean {
	return term ? term !== 'dumb' : platform === 'win32';
}

/** Windows Terminal and the terminals in editors name themselves. The console of old doesn't. */
function hasOldFont({ TERM, WT_SESSION, TERM_PROGRAM }: NodeJS.ProcessEnv, platform: NodeJS.Platform): boolean {
	return platform === 'win32' ? !(WT_SESSION || TERM_PROGRAM || TERM) : TERM === 'linux';
}
