/** The look of the pages the CLI shows in the browser. */
export const RESULT_PAGE_STYLE = `
* { box-sizing: border-box; margin: 0; }
:root { --mono: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; }
body {
	min-height: 100vh;
	display: grid;
	place-items: center;
	padding: 32px 20px;
	color: #f2f1ef;
	background: radial-gradient(#ffffff12 1px, transparent 1px) 0 0 / 24px 24px, #0c0c0d;
	font: 16px/1.6 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
	-webkit-font-smoothing: antialiased;
}
.success { --mark: #5fd68b; }
.neutral { --mark: #a5a29c; }
main { width: 100%; max-width: 520px; }
header { display: flex; align-items: center; gap: 12px; margin-bottom: 36px; font-weight: 600; }
header b { margin-left: 2px; color: #a5a29c; font: 500 14px var(--mono); }
.logo { width: 36px; height: 36px; }
h1 { margin-bottom: 10px; font-size: 32px; line-height: 1.2; letter-spacing: -.02em; text-wrap: balance; }
p { color: #b5b2ac; text-wrap: pretty; }
.terminal {
	margin-top: 32px;
	overflow: hidden;
	border: 1px solid #2c2c2f;
	border-radius: 12px;
	background: #141416;
	font: 14px/1.5 var(--mono);
}
.bar { display: flex; align-items: center; gap: 7px; padding: 12px 14px; border-bottom: 1px solid #242427; }
.bar i { width: 10px; height: 10px; border-radius: 50%; background: #38383c; }
.bar span { margin-left: 8px; color: #8b8882; font-size: 12px; }
.lines { display: grid; gap: 8px; padding: 18px; }
.line { display: flex; align-items: center; }
.prompt, .mark { flex: none; width: 22px; color: #8b8882; }
.mark { color: var(--mark); font-weight: 700; }
.next { color: #b5b2ac; }
.cursor { width: 8px; height: 17px; margin-left: 8px; background: var(--mark); }
@media (prefers-reduced-motion: no-preference) {
	.outcome, .next { animation: appear .3s ease-out .25s backwards; }
	.next { animation-delay: .6s; }
	.cursor { animation: blink 1.1s steps(1) infinite; }
	@keyframes appear { from { opacity: 0; transform: translateY(4px); } }
	@keyframes blink { 50% { opacity: 0; } }
}
@media (max-width: 420px) { h1 { font-size: 27px; } .terminal { font-size: 12.5px; } }
`;
