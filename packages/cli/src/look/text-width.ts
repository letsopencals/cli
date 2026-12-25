const GRAPHEMES = new Intl.Segmenter('en', { granularity: 'grapheme' });
const PRINTABLE_ASCII = /^[ -~]*$/;
const MARK = /^\p{M}/u;
/** Pictures that are shown two columns wide by themselves, or because the character after them asks for it. */
const PICTURE = /\p{Emoji_Presentation}|\ufe0f/u;
/** Chinese, Japanese and Korean writing, with its full-width punctuation and letters. */
const WIDE =
	/^[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]/u;

/** How many columns of a terminal the text takes. */
export function textWidth(text: string): number {
	if (PRINTABLE_ASCII.test(text)) return text.length;

	let width = 0;
	for (const { segment } of GRAPHEMES.segment(text)) {
		if (!MARK.test(segment)) width += PICTURE.test(segment) || WIDE.test(segment) ? 2 : 1;
	}

	return width;
}
