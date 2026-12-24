import { stripVTControlCharacters } from 'node:util';

const LINE_BREAKS_AND_TABS = /[\t\n\v\f\r\u0085\u2028\u2029]+/g;

/** Control, invisible and text-direction characters: they could move the cursor or make text read as something else. */
const UNPRINTABLE = /\p{C}/gu;

const UNPRINTABLE_EXCEPT_LINE_BREAKS_AND_TABS = /[^\P{C}\n\t]/gu;

/** Text that is safe to print as one line. */
export function plainLine(text: string): string {
	return stripVTControlCharacters(text).replace(LINE_BREAKS_AND_TABS, ' ').replace(UNPRINTABLE, '');
}

/** Text that is safe inside a JSON document. Line breaks and tabs stay, because JSON escapes them. */
export function plainText(text: string): string {
	return stripVTControlCharacters(text).replace(UNPRINTABLE_EXCEPT_LINE_BREAKS_AND_TABS, '');
}
