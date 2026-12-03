// Pure logic for DOT Diagrams: scan DOT source, read directives, map [[wikilinks]], inject theme colors.
// No Obsidian and no DOM here. Every function takes text and returns text, so vitest and the golden vectors cover it.

export type SegKind = 'code' | 'string' | 'comment' | 'html';
export interface Seg {
	kind: SegKind;
	start: number;
	end: number;
}

/** Free layout engines. */
export const FREE_ENGINES = ['dot', 'neato', 'circo'] as const;
/** Layout engines that need Pro. */
export const PRO_ENGINES = ['fdp', 'sfdp', 'twopi', 'osage'] as const;
export const ALL_ENGINES = [...FREE_ENGINES, ...PRO_ENGINES] as const;
export type Engine = (typeof ALL_ENGINES)[number];

export function isEngine(name: string): name is Engine {
	return (ALL_ENGINES as readonly string[]).includes(name);
}

/** Hex colors that Graphviz reads. `bg2` fills nodes and clusters. */
export interface Palette {
	fg: string;
	muted: string;
	bg2: string;
	border: string;
	accent: string;
}

export const LIGHT_PALETTE: Palette = { fg: '#222222', muted: '#6b6b6b', bg2: '#f2f3f5', border: '#c9c9cf', accent: '#7c5cd6' };
export const DARK_PALETTE: Palette = { fg: '#dadada', muted: '#a3a3a3', bg2: '#262626', border: '#4a4a4a', accent: '#a78bfa' };

/** Splits DOT source into code, string, comment and HTML-string segments. Segments cover the whole text in order. */
export function scan(src: string): Seg[] {
	const segs: Seg[] = [];
	let i = 0;
	let codeStart = 0;
	const flush = (end: number): void => {
		if (end > codeStart) segs.push({ kind: 'code', start: codeStart, end });
	};
	while (i < src.length) {
		const found = segAt(src, i);
		if (found) {
			flush(i);
			segs.push(found);
			i = found.end;
			codeStart = i;
		} else i++;
	}
	flush(src.length);
	return segs;
}

/** The string, comment or HTML segment that starts at index i, or null for plain code. */
function segAt(src: string, i: number): Seg | null {
	const c = src[i];
	const two = src.slice(i, i + 2);
	if (c === '"') return { kind: 'string', start: i, end: endOfString(src, i) };
	if (two === '//') return { kind: 'comment', start: i, end: endOfLine(src, i) };
	if (two === '/*') {
		const close = src.indexOf('*/', i + 2);
		return { kind: 'comment', start: i, end: close < 0 ? src.length : close + 2 };
	}
	if (c === '#' && /^[ \t]*$/.test(src.slice(src.lastIndexOf('\n', i - 1) + 1, i))) return { kind: 'comment', start: i, end: endOfLine(src, i) };
	if (c === '<') return { kind: 'html', start: i, end: endOfHtml(src, i) };
	return null;
}

function endOfLine(src: string, i: number): number {
	const nl = src.indexOf('\n', i);
	return nl < 0 ? src.length : nl;
}

function endOfString(src: string, i: number): number {
	for (let j = i + 1; j < src.length; j++) {
		if (src[j] === '\\') j++;
		else if (src[j] === '"') return j + 1;
	}
	return src.length;
}

function endOfHtml(src: string, i: number): number {
	let depth = 0;
	for (let j = i; j < src.length; j++) {
		if (src[j] === '<') depth++;
		else if (src[j] === '>' && --depth === 0) return j + 1;
	}
	return src.length;
}

/** Layout engine, style preset, width and alignment that the author asked for in comment lines such as `// engine: neato`. */
export interface Directives {
	engine: string | null;
	preset: string | null;
	/** The text after `// width:` as written, trimmed. viewOptions checks it. */
	width: string | null;
	/** The text after `// align:` as written, trimmed. viewOptions checks it. */
	align: string | null;
}

const DIRECTIVE = /^[ \t]*(?:\/\/|#|\/\*)[ \t]*(engine|layout|preset|style)[ \t]*[:=][ \t]*([A-Za-z][\w-]*)[ \t]*(?:\*\/)?[ \t]*$/;
const VIEW_DIRECTIVE = /^[ \t]*(?:\/\/|#|\/\*)[ \t]*(width|align)[ \t]*[:=][ \t]*(.*?)[ \t]*(?:\*\/)?[ \t]*$/;

/** Reads `// engine: name`, `// preset: name`, `// width: value` and `// align: value` from comment lines. The first one of each kind wins. */
export function parseDirectives(src: string): Directives {
	const out: Directives = { engine: null, preset: null, width: null, align: null };
	for (const seg of scan(src)) {
		if (seg.kind !== 'comment') continue;
		const lineStart = src.lastIndexOf('\n', seg.start - 1) + 1;
		const line = src.slice(lineStart, seg.end);
		const view = VIEW_DIRECTIVE.exec(line);
		if (view) {
			const key = view[1] === 'width' ? 'width' : 'align';
			out[key] ??= view[2] ?? '';
			continue;
		}
		const m = DIRECTIVE.exec(line);
		if (!m) continue;
		const key = m[1] === 'engine' || m[1] === 'layout' ? 'engine' : 'preset';
		out[key] ??= (m[2] ?? '').toLowerCase();
	}
	return out;
}

/** Width modes that a setting can hold. A block can also give a percent or a pixel size. */
export const WIDTH_MODES = ['fit', 'natural'] as const;
export type WidthMode = (typeof WIDTH_MODES)[number];
export const ALIGNS = ['left', 'center', 'right'] as const;
export type Align = (typeof ALIGNS)[number];

export const WIDTH_PERCENT_MIN = 10;
export const WIDTH_PERCENT_MAX = 100;
export const WIDTH_PX_MIN = 50;
export const WIDTH_PX_MAX = 4000;

export function isWidthMode(v: string): v is WidthMode {
	return (WIDTH_MODES as readonly string[]).includes(v);
}

export function isAlign(v: string): v is Align {
	return (ALIGNS as readonly string[]).includes(v);
}

/** How a diagram sits in the note. `width` is `fit`, `natural`, a percent such as `60%` or a pixel size such as `480px`. */
export interface ViewOptions {
	width: string;
	align: Align;
	notes: string[];
}

export interface ViewDefaults {
	width: WidthMode;
	align: Align;
}

/** The checked width text (`fit`, `natural`, `60%`, `480px`), or null when the value is not valid. */
export function parseWidth(value: string): string | null {
	const v = value.trim().toLowerCase();
	if (isWidthMode(v)) return v;
	const m = /^(\d+(?:\.\d+)?)[ \t]*(%|px)$/.exec(v);
	if (!m) return null;
	const n = Number(m[1]);
	const [lo, hi] = m[2] === '%' ? [WIDTH_PERCENT_MIN, WIDTH_PERCENT_MAX] : [WIDTH_PX_MIN, WIDTH_PX_MAX];
	return n >= lo && n <= hi ? `${n}${m[2]}` : null;
}

/**
 * Width and alignment of a diagram from `// width:` and `// align:` lines. With a `// file:` line, the lines of that file count too,
 * and lines of the block win over lines of the file. A value that is not valid gives the default and a note.
 * Graphviz never sees these values: they stay comments, and plan() does not read them.
 */
export function viewOptions(block: string, fileText: string | undefined, defaults: ViewDefaults): ViewOptions {
	const dir = parseDirectives(block);
	if (fileText !== undefined) {
		const fromFile = parseDirectives(fileText);
		dir.width ??= fromFile.width;
		dir.align ??= fromFile.align;
	}
	const out: ViewOptions = { width: defaults.width, align: defaults.align, notes: [] };
	if (dir.width !== null) {
		const width = parseWidth(dir.width);
		if (width === null) out.notes.push(`Unknown width "${dir.width}". Use fit, natural, ${WIDTH_PERCENT_MIN}% to ${WIDTH_PERCENT_MAX}%, or ${WIDTH_PX_MIN}px to ${WIDTH_PX_MAX}px.`);
		else out.width = width;
	}
	if (dir.align !== null) {
		const align = dir.align.toLowerCase();
		if (isAlign(align)) out.align = align;
		else out.notes.push(`Unknown alignment "${dir.align}". Use left, center or right.`);
	}
	return out;
}

const FILE_DIRECTIVE = /^[ \t]*(?:\/\/|#|\/\*)[ \t]*file[ \t]*[:=][ \t]*(.+?)[ \t]*(?:\*\/)?[ \t]*$/;
const DOT_FILE = /\.(?:dot|gv)$/i;

/** The vault file named by `// file: path` (a `# file:` line and a block comment work too), or null. `[[name.dot]]` and quotes around the path are removed. The first line wins. A block with graph text of its own keeps it, so the line counts only in a block of comments. */
export function parseFileDirective(src: string): string | null {
	const segs = scan(src);
	if (segs.some((s) => s.kind !== 'comment' && src.slice(s.start, s.end).trim() !== '')) return null;
	for (const seg of segs) {
		if (seg.kind !== 'comment') continue;
		const lineStart = src.lastIndexOf('\n', seg.start - 1) + 1;
		const m = FILE_DIRECTIVE.exec(src.slice(lineStart, seg.end));
		if (!m) continue;
		let path = (m[1] ?? '').trim();
		const link = parseWikiLink(path);
		if (link) path = link.target;
		path = path.replace(/^(["'])(.*)\1$/, '$2').trim();
		return path === '' ? null : path;
	}
	return null;
}

/** A message when the path is not a DOT file, else null. Only .dot and .gv files are read. */
export function fileProblem(path: string): string | null {
	return DOT_FILE.test(path) ? null : `"${path}" is not a DOT file. DOT Diagrams reads files that end in .dot or .gv.`;
}

export interface EngineChoice {
	engine: Engine;
	note: string | null;
}

/** Picks the engine. Free users get dot, neato and circo; a Pro-only or unknown name falls back and says why. */
export function resolveEngine(requested: string | null, fallback: Engine, pro: boolean): EngineChoice {
	const base: Engine = !pro && !(FREE_ENGINES as readonly string[]).includes(fallback) ? 'dot' : fallback;
	if (requested === null) return { engine: base, note: null };
	if (!isEngine(requested)) return { engine: base, note: `Unknown layout engine "${requested}". Used ${base}.` };
	if (!pro && (PRO_ENGINES as readonly string[]).includes(requested)) return { engine: base, note: `The ${requested} layout engine is a Pro feature. Used ${base}.` };
	return { engine: requested, note: null };
}

interface Tok {
	text: string;
	kind: 'id' | 'punct';
}

/** The text of a quoted DOT string: `\"` gives `"`, and a backslash before a line break joins the two lines, as Graphviz reads it. */
function unquote(raw: string): string {
	const inner = raw.slice(1, raw.length > 1 && raw.endsWith('"') ? -1 : undefined);
	return inner.replace(/\\\r?\n/g, '').replace(/\\"/g, '"');
}

/** IDs and punctuation of DOT code. Comments are dropped. `"a" + "b"` gives one ID, as in Graphviz. */
function tokens(src: string): Tok[] {
	const out: Tok[] = [];
	let joinNext = false;
	for (const seg of scan(src)) {
		const text = src.slice(seg.start, seg.end);
		if (seg.kind === 'comment') continue;
		if (seg.kind === 'string') {
			const value = unquote(text);
			const last = out[out.length - 1];
			if (joinNext && last) last.text += value;
			else out.push({ text: value, kind: 'id' });
			joinNext = false;
			continue;
		}
		if (seg.kind === 'html') {
			out.push({ text: text.slice(1, -1), kind: 'id' });
			joinNext = false;
			continue;
		}
		for (const m of text.matchAll(/->|--|[\w.\u0080-￿]+|\S/g)) {
			const t = m[0];
			if (t === '+' && out[out.length - 1]?.kind === 'id') {
				joinNext = true;
				continue;
			}
			joinNext = false;
			out.push({ text: t, kind: t === '->' || t === '--' || !/^[\w.\u0080-￿]/.test(t) ? 'punct' : 'id' });
		}
	}
	return out;
}

/**
 * The value of the `layout` attribute of the root graph, or null. Graphviz reads this attribute and then ignores the engine
 * that the plugin gives it. A `layout=x` statement and a `graph [layout=x]` list in the root graph count; the last one wins.
 * Lists on nodes and edges and the lines of subgraphs do not count, because Graphviz reads only the root graph.
 */
export function layoutAttribute(src: string): string | null {
	const toks = tokens(src);
	let depth = 0;
	let list: 'graph' | 'other' | null = null;
	let value: string | null = null;
	for (let i = 0; i < toks.length; i++) {
		const t = toks[i];
		if (!t) continue;
		if (t.kind === 'punct') {
			if (t.text === '{' && list === null) depth++;
			else if (t.text === '}' && list === null) depth--;
			else if (t.text === '[' && list === null) list = toks[i - 1]?.text.toLowerCase() === 'graph' ? 'graph' : 'other';
			else if (t.text === ']') list = null;
			continue;
		}
		const eq = toks[i + 1];
		const val = toks[i + 2];
		if (t.text !== 'layout' || eq?.text !== '=' || eq.kind !== 'punct' || val?.kind !== 'id') continue;
		if (depth === 1 && list !== 'other') value = val.text;
		i += 2;
	}
	return value;
}

export type AttrMap = Record<string, string>;
export interface Defaults {
	graph: AttrMap;
	node: AttrMap;
	edge: AttrMap;
}

/** Default attributes that follow the Obsidian theme: transparent background, text and lines in the text color. */
export function themeDefaults(p: Palette): Defaults {
	return {
		graph: { bgcolor: 'transparent', color: p.border, fontcolor: p.fg, fillcolor: p.bg2 },
		node: { color: p.fg, fontcolor: p.fg, fillcolor: p.bg2 },
		edge: { color: p.muted, fontcolor: p.fg },
	};
}

/** Style presets (Pro). Each one sets defaults for graph, node and edge; they do not follow the theme on purpose. */
export const PRESETS: Record<string, Defaults> = {
	clean: {
		graph: { pad: '0.3', nodesep: '0.5', ranksep: '0.6' },
		node: { shape: 'box', style: 'rounded,filled', margin: '0.2,0.1', penwidth: '1.2' },
		edge: { arrowsize: '0.8' },
	},
	blueprint: {
		graph: { bgcolor: '#0b3d91', color: '#e8f1ff', fontcolor: '#e8f1ff', pad: '0.3' },
		node: { shape: 'box', color: '#e8f1ff', fontcolor: '#e8f1ff', fillcolor: '#0b3d91', style: 'filled', fontname: 'Courier' },
		edge: { color: '#e8f1ff', fontcolor: '#e8f1ff', style: 'dashed' },
	},
	mono: {
		graph: { bgcolor: '#ffffff', color: '#222222', fontcolor: '#111111', fillcolor: '#e6e6e6' },
		node: { shape: 'box', color: '#222222', fontcolor: '#111111', fillcolor: '#e6e6e6', style: 'filled' },
		edge: { color: '#222222', fontcolor: '#111111' },
	},
	pastel: {
		graph: { bgcolor: '#fffaf0', color: '#b8a99a', fontcolor: '#2b2b2b', fillcolor: '#fde2e4' },
		node: { shape: 'box', color: '#b8a99a', fontcolor: '#2b2b2b', fillcolor: '#cddafd', style: 'rounded,filled' },
		edge: { color: '#6b7280', fontcolor: '#2b2b2b' },
	},
	contrast: {
		graph: { pad: '0.3' },
		node: { shape: 'box', penwidth: '2.5', fontsize: '16', fontname: 'Helvetica-Bold' },
		edge: { penwidth: '2', arrowsize: '1.2' },
	},
};

export const PRESET_NAMES = Object.keys(PRESETS);

/** Merges a preset over the theme defaults. An unknown or empty preset name leaves the theme defaults as they are. */
export function buildDefaults(p: Palette, preset: string | null, background?: string): Defaults {
	const base = themeDefaults(p);
	if (background) base.graph.bgcolor = background;
	const over = preset && PRESET_NAMES.includes(preset) ? PRESETS[preset] : undefined;
	if (!over) return base;
	return { graph: { ...base.graph, ...over.graph }, node: { ...base.node, ...over.node }, edge: { ...base.edge, ...over.edge } };
}

const quote = (v: string): string => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** One line of default statements, such as `graph [bgcolor="transparent"]; node [color="#222"]; edge [color="#555"];`. */
export function defaultsText(d: Defaults): string {
	const part = (kind: keyof Defaults): string => {
		const attrs = Object.entries(d[kind]).map(([k, v]) => `${k}=${quote(v)}`);
		return attrs.length ? `${kind} [${attrs.join(' ')}];` : '';
	};
	return [part('graph'), part('node'), part('edge')].filter(Boolean).join(' ');
}

/** Index just after the `{` that opens the first graph, or -1. Comments, strings and HTML are skipped. */
export function openerEnd(src: string): number {
	for (const seg of scan(src)) {
		if (seg.kind !== 'code') continue;
		const at = src.slice(seg.start, seg.end).indexOf('{');
		if (at >= 0) return seg.start + at + 1;
	}
	return -1;
}

/** Inserts text right after the opening brace, on the same line, so line numbers in error messages stay true. */
export function insertAfterOpener(src: string, text: string): string {
	const at = openerEnd(src);
	if (at < 0 || text === '') return src;
	return `${src.slice(0, at)} ${text}${src.slice(at)}`;
}

/** Index of the `}` that closes the first graph, or -1. Comments, strings and HTML are skipped. */
export function closerStart(src: string): number {
	const from = openerEnd(src);
	if (from < 0) return -1;
	let depth = 1;
	for (const seg of scan(src)) {
		if (seg.kind !== 'code' || seg.end <= from) continue;
		for (let i = Math.max(seg.start, from); i < seg.end; i++) {
			if (src[i] === '{') depth++;
			else if (src[i] === '}' && --depth === 0) return i;
		}
	}
	return -1;
}

/** Inserts text right before the brace that closes the first graph, on the same line. Without that brace, after the opening brace. */
export function insertBeforeCloser(src: string, text: string): string {
	const at = closerStart(src);
	if (text === '') return src;
	if (at < 0) return insertAfterOpener(src, text);
	return `${src.slice(0, at)} ${text} ${src.slice(at)}`;
}

export interface WikiLink {
	target: string;
	alias: string | null;
}

/** Reads `[[Note]]`, `[[Note#Heading]]` or `[[Note|Alias]]` that fills the whole text. */
export function parseWikiLink(text: string): WikiLink | null {
	const m = /^\[\[([^\][|]+?)(?:\|([^\][]+?))?\]\]$/.exec(text.trim());
	return m ? { target: (m[1] ?? '').trim(), alias: m[2] ? m[2].trim() : null } : null;
}

const WIKI_IN_TEXT = /\[\[([^\][|]+?)(?:\|([^\][]+?))?\]\]/g;

/** The URL that a linked node gets. The click handler reads it back with hrefTarget. */
export function linkHref(target: string): string {
	return `dd:${encodeURIComponent(target)}`;
}

/** The note link of a `dd:` URL, or null for any other URL. */
export function hrefTarget(href: string): string | null {
	if (!href.startsWith('dd:')) return null;
	try {
		return decodeURIComponent(href.slice(3));
	} catch {
		return null;
	}
}

const display = (l: WikiLink): string => l.alias ?? l.target;
const dotEscape = (s: string): string => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

interface Edit {
	start: number;
	end: number;
	text: string;
}

interface AttrList {
	start: number;
	end: number;
	hasUrl: boolean;
	hasLabel: boolean;
}

/** Ranges of `[ ... ]` attribute lists outside strings, with whether the list sets URL or href, and label. */
function attrLists(src: string, segs: Seg[]): AttrList[] {
	const lists: AttrList[] = [];
	let open = -1;
	for (const seg of segs) {
		if (seg.kind !== 'code') continue;
		for (let i = seg.start; i < seg.end; i++) {
			if (src[i] === '[' && open < 0) open = i;
			else if (src[i] === ']' && open >= 0) {
				lists.push({ start: open, end: i, hasUrl: false, hasLabel: false });
				open = -1;
			}
		}
	}
	for (const l of lists) {
		const code = segs
			.filter((s) => s.kind === 'code' && s.end > l.start && s.start < l.end)
			.map((s) => src.slice(Math.max(s.start, l.start), Math.min(s.end, l.end)))
			.join(' ');
		l.hasUrl = /\b(?:URL|href)\s*=/i.test(code);
		l.hasLabel = /\blabel\s*=/i.test(code);
	}
	return lists;
}

/** Text before index `at` on its code segment, to read the attribute name that comes before a string. */
function keyBefore(src: string, at: number): string | null {
	const m = /([A-Za-z_]\w*)\s*=\s*$/.exec(src.slice(Math.max(0, at - 40), at));
	return m ? (m[1] ?? '').toLowerCase() : null;
}

/** The code text next to segment k, comments and white space skipped: after it (`dir` 1) or before it (`dir` -1). */
function codeNear(src: string, segs: Seg[], k: number, dir: 1 | -1): { text: string; at: number } {
	for (let j = k + dir; j >= 0 && j < segs.length; j += dir) {
		const s = segs[j];
		if (!s || s.kind === 'comment') continue;
		const text = src.slice(s.start, s.end);
		if (text.trim() === '') continue;
		if (s.kind !== 'code') return { text: '', at: -1 };
		const at = dir === 1 ? s.start + text.length - text.trimStart().length : s.start + text.trimEnd().length;
		return { text: dir === 1 ? text.trimStart() : text.trimEnd(), at };
	}
	return { text: '', at: -1 };
}

export interface MapResult {
	source: string;
	links: number;
}

/**
 * Maps `[[wikilinks]]` for Graphviz.
 * - A quoted node id that is only a link, `"[[Note]]"`, shows the note name (or alias) and, with links on, opens the note.
 * - `URL="[[Note]]"` or `href=...` becomes a `dd:` URL (links on) or is emptied (links off).
 * - A label with a link, `label="See [[Note]]"`, shows plain text, and with links on the node opens the first note.
 * The label and URL of a link node go before the closing brace of the graph, so the node defaults of the author apply to the node.
 * A label or URL that the author set on the node wins. The text keeps its line breaks, so error line numbers stay true.
 */
export function mapWikilinks(src: string, links: boolean): MapResult {
	if (!src.includes('[[')) return { source: src, links: 0 };
	const segs = scan(src);
	const lists = attrLists(src, segs);
	const edits: Edit[] = [];
	const ids = new Map<string, { link: WikiLink; own: AttrList[] }>();
	let count = 0;
	segs.forEach((seg, k) => {
		if (seg.kind !== 'string') return;
		const raw = src.slice(seg.start, seg.end);
		const inner = raw.slice(1, raw.endsWith('"') && raw.length > 1 ? -1 : undefined);
		if (!inner.includes('[[')) return;
		const list = lists.find((l) => seg.start > l.start && seg.end <= l.end);
		if (list) {
			count += mapInList(src, seg, inner, list, links, edits);
			return;
		}
		const key = keyBefore(src, seg.start);
		// A graph attribute such as label="[[Home]]" is not a node.
		if (key !== null) {
			count += mapValue(key, seg, inner, links, edits) === 'url' ? 1 : 0;
			return;
		}
		const next = codeNear(src, segs, k, 1);
		// The name of a graph or a subgraph is not a node.
		if (next.text.startsWith('{')) return;
		const link = parseWikiLink(inner);
		if (!link) return;
		const entry = ids.get(raw) ?? { link, own: [] };
		ids.set(raw, entry);
		// A node statement, "[[Note]]" [label=...], can set its own label and URL. An edge statement cannot.
		const prev = codeNear(src, segs, k, -1);
		const own = next.text.startsWith('[') && !/(?:->|--)$/.test(prev.text) ? lists.find((l) => l.start === next.at) : undefined;
		if (own) entry.own.push(own);
	});
	const decl = [...ids]
		.map(([raw, { link, own }]) => {
			const attrs: string[] = [];
			if (!own.some((l) => l.hasLabel)) attrs.push(`label="${dotEscape(display(link))}"`);
			if (links && !own.some((l) => l.hasUrl)) {
				attrs.push(`URL="${linkHref(link.target)}"`);
				count++;
			}
			return attrs.length ? `${raw} [${attrs.join(' ')}];` : '';
		})
		.filter(Boolean)
		.join(' ');
	return { source: insertBeforeCloser(applyEdits(src, edits), decl), links: count };
}

/** Adds the edit for one attribute value with a link. Returns 'url' when it made a dd: URL, else the first link of a label, or null. */
function mapValue(key: string, seg: Seg, inner: string, links: boolean, edits: Edit[]): 'url' | WikiLink | null {
	if (key === 'url' || key === 'href') {
		const link = parseWikiLink(inner);
		if (!link) return null;
		edits.push({ start: seg.start, end: seg.end, text: links ? `"${linkHref(link.target)}"` : '""' });
		return links ? 'url' : null;
	}
	if (key !== 'label' && key !== 'xlabel' && key !== 'tooltip') return null;
	let first: WikiLink | null = null;
	const text = inner.replace(WIKI_IN_TEXT, (_m, t: string, a?: string) => {
		const l: WikiLink = { target: t.trim(), alias: a ? a.trim() : null };
		first ??= l;
		return dotEscape(display(l));
	});
	edits.push({ start: seg.start, end: seg.end, text: `"${text}"` });
	return first;
}

/** Adds the edits for one string inside an attribute list. Returns how many links it made. */
function mapInList(src: string, seg: Seg, inner: string, list: AttrList, links: boolean, edits: Edit[]): number {
	const key = keyBefore(src, seg.start);
	if (key === null) return 0;
	const got = mapValue(key, seg, inner, links, edits);
	if (got === 'url') return 1;
	if (!links || got === null || list.hasUrl) return 0;
	list.hasUrl = true;
	edits.push({ start: seg.end, end: seg.end, text: ` URL="${linkHref(got.target)}"` });
	return 1;
}

function applyEdits(src: string, edits: Edit[]): string {
	const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
	let out = '';
	let at = 0;
	for (const e of sorted) {
		out += src.slice(at, e.start) + e.text;
		at = e.end;
	}
	return out + src.slice(at);
}

/**
 * Cleans the SVG text that Graphviz writes: drops its XML comments (they repeat node ids) and shows a wikilink node id
 * in a <title> tooltip as the note name or alias.
 */
export function tidySvg(svg: string): string {
	return svg
		.replace(/<!--[\s\S]*?-->\s*/g, '')
		.replace(/<title>([\s\S]*?)<\/title>/g, (_m, t: string) => `<title>${t.replace(WIKI_IN_TEXT, (_w, target: string, alias?: string) => (alias ? alias.trim() : target.trim()))}</title>`);
}

/** Number of `->` and `--` edge operators outside strings and comments. */
export function countEdges(src: string): number {
	let n = 0;
	for (const seg of scan(src)) {
		if (seg.kind !== 'code') continue;
		n += (src.slice(seg.start, seg.end).match(/->|--/g) ?? []).length;
	}
	return n;
}

/** A message when the source is over the size limits, else null. Layout runs on the main thread, so big graphs are capped. */
export function sizeProblem(src: string, maxChars: number, maxEdges: number): string | null {
	if (src.length > maxChars) return `This diagram has ${src.length} characters. The limit is ${maxChars}. Reduce the graph text.`;
	const edges = countEdges(src);
	if (edges > maxEdges) return `This diagram has ${edges} edges. The limit is ${maxEdges}. Raise it in the DOT Diagrams settings.`;
	return null;
}

export interface DotError {
	line: number | null;
	message: string;
}

/** Turns the text that Graphviz throws into a line number and a short sentence. */
export function parseError(raw: string): DotError {
	const lines = raw
		.split('\n')
		.map((l) => l.replace(/^(?:Error|Warning):\s*(?:<stdin>:\s*)?/, '').trim())
		.filter(Boolean);
	const first = lines.find((l) => /line \d+/.test(l)) ?? lines[0] ?? 'Graphviz could not draw this diagram.';
	const m = /\bline (\d+)/.exec(first);
	const message = first.replace(/\s+in line \d+/, '').replace(/^./, (c) => c.toUpperCase());
	return { line: m ? Number(m[1]) : null, message };
}

/** The source line with that number (1-based), cut to 120 characters, or "". */
export function excerptLine(src: string, line: number | null): string {
	if (line === null || !Number.isInteger(line) || line < 1) return '';
	const text = (src.split('\n')[line - 1] ?? '').replace(/\r$/, '');
	return text.length > 120 ? `${text.slice(0, 117)}...` : text;
}

export interface Plan {
	source: string;
	engine: Engine;
	preset: string | null;
	notes: string[];
	links: number;
}

export interface PlanOptions {
	pro: boolean;
	defaultEngine: Engine;
	defaultPreset: string;
	palette: Palette;
	/** Map wikilinks to clickable nodes. Default: the value of pro. Off for exported files. */
	links?: boolean;
	/** Graph background. Default: transparent, so the theme shows through. Exports use white. */
	background?: string;
	/** Text of the file that a `// file:` line names. It replaces the graph text of the block. Engine and preset lines of the block win over lines in the file. */
	fileText?: string;
}

/** The whole preprocessing: directives, engine choice, preset, wikilinks, theme defaults. */
export function plan(block: string, o: PlanOptions): Plan {
	const raw = o.fileText ?? block;
	const dir = parseDirectives(block);
	if (o.fileText !== undefined) {
		const fromFile = parseDirectives(o.fileText);
		dir.engine ??= fromFile.engine;
		dir.preset ??= fromFile.preset;
	}
	const notes: string[] = [];
	// Graphviz uses a `layout` attribute of the graph before the engine that it gets. For a free user, that attribute goes through the same gate as the comment line.
	const attr = o.pro ? null : layoutAttribute(raw);
	const choice = resolveEngine(attr ?? dir.engine, o.defaultEngine, o.pro);
	if (choice.note) notes.push(choice.note);
	const wanted = dir.preset ?? (o.defaultPreset || null);
	let preset: string | null = null;
	if (wanted && !PRESET_NAMES.includes(wanted)) notes.push(`Unknown preset "${wanted}". Known presets: ${PRESET_NAMES.join(', ')}.`);
	else if (wanted && !o.pro) notes.push(`The ${wanted} preset is a Pro feature. Used the theme colors.`);
	else preset = wanted;
	const mapped = mapWikilinks(raw, o.links ?? o.pro);
	const source = insertAfterOpener(mapped.source, defaultsText(buildDefaults(o.palette, preset, o.background)));
	return { source, engine: choice.engine, preset, notes, links: mapped.links };
}

/**
 * The text that Graphviz gets for a plan. For a free user, the last statement of the root graph sets the engine of the plan.
 * The last value wins in Graphviz, so no `layout` text of the author can replace it, also a form that layoutAttribute does not read.
 * Pass the same pro value that made the plan.
 */
export function graphvizSource(p: Plan, pro: boolean): string {
	return pro ? p.source : insertBeforeCloser(p.source, `layout="${p.engine}";`);
}

/** CSS color text such as `rgb(218, 218, 218)`, `rgba(0, 0, 0, 0.5)` or `#abc` as `#rrggbb` or `#rrggbbaa`. Null when it does not parse. */
export function cssColorToHex(css: string): string | null {
	const t = css.trim().toLowerCase();
	const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(t);
	if (hex) {
		const h = hex[1] ?? '';
		const full = h.length <= 4 ? [...h].map((c) => c + c).join('') : h;
		return `#${full}`;
	}
	const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(t);
	if (!m) return null;
	const r = Number(m[1]);
	const g = Number(m[2]);
	const b = Number(m[3]);
	const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? Number.parseFloat(m[4]) / 100 : Number(m[4]);
	if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b) || !Number.isFinite(a)) return null;
	const two = (n: number): string => Math.min(255, Math.max(0, Math.round(n))).toString(16).padStart(2, '0');
	const alpha = a >= 1 ? '' : two(a * 255);
	return `#${two(r)}${two(g)}${two(b)}${alpha}`;
}

export interface Block {
	start: number;
	end: number;
	lang: string;
	source: string;
}

/** All DOT or Graphviz fenced blocks in a note, in document order. start and end are the 0-based fence lines. */
export function findAllBlocks(text: string): Block[] {
	const lines = text.split('\n');
	const out: Block[] = [];
	let open = -1;
	let fence = '';
	let lang = '';
	for (let i = 0; i < lines.length; i++) {
		const m = /^( {0,3})(`{3,}|~{3,})\s*([\w-]*)/.exec(lines[i] ?? '');
		if (open < 0 && m) {
			open = i;
			fence = m[2] ?? '';
			lang = (m[3] ?? '').toLowerCase();
		} else if (open >= 0 && m && (m[2] ?? '').startsWith(fence.charAt(0)) && (m[2] ?? '').length >= fence.length && (lines[i] ?? '').trim() === (m[2] ?? '')) {
			if (lang === 'dot' || lang === 'graphviz') out.push({ start: open, end: i, lang, source: lines.slice(open + 1, i).join('\n') });
			open = -1;
		}
	}
	return out;
}

/** The DOT or Graphviz fenced block that holds a line (0-based), or null. start and end are the fence lines. */
export function findBlockAt(text: string, line: number): Block | null {
	return findAllBlocks(text).find((b) => line >= b.start && line <= b.end) ?? null;
}
