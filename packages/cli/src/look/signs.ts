/** The characters that aren't letters, all one column wide. */
export const SIGNS = {
	brand: '▣',
	done: '✔',
	failed: '✖',
	warning: '▲',
	current: '❯',
	live: '●',
	filled: '━',
	line: '─',
	side: '│',
	corners: { top: ['╭', '╮'], bottom: ['╰', '╯'] },
	loader: ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'],
} as const;

/** For consoles whose fonts have only the characters of old. */
const OLD_SIGNS: Readonly<Record<string, string>> = {
	'▣': '■',
	'✔': '√',
	'✖': 'x',
	'▲': '!',
	'❯': '>',
	'●': '*',
	'━': '=',
	'╭': '┌',
	'╮': '┐',
	'╰': '└',
	'╯': '┘',
	'…': '.',
	...Object.fromEntries(SIGNS.loader.map((sign, index) => [sign, ['-', '\\', '|', '/'][index % 4] ?? '-'])),
};
const NEW_SIGN = new RegExp(`[${Object.keys(OLD_SIGNS).join('')}]`, 'g');

export function withOldSigns(text: string): string {
	return text.replace(NEW_SIGN, (sign) => OLD_SIGNS[sign] ?? sign);
}
