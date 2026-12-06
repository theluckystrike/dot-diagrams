import { Keymap, Notice, Plugin, SuggestModal, TFile, debounce, normalizePath, type App, type Editor, type MarkdownFileInfo, type MarkdownView } from 'obsidian';
import type { SponsorsManager } from './license/index';
import { createGitHubSponsors } from './license/github-obsidian';
import { DotBlock } from './block';
import { LIGHT_PALETTE, sizeProblem, fileProblem, findAllBlocks, findBlockAt, graphvizSource, parseFileDirective, plan as makePlan, type Plan } from './dot';
import { SPONSORS, bindPro, isPro, onProChange, resetPro, showUpgradeNotice } from './pro';
import { layoutSvg, readPalette, svgToPng, type Layout } from './render';
import { DEFAULT_SETTINGS, MAX_CHARS, DotDiagramsSettingTab, normalizeSettings, type DotDiagramsSettings } from './settings';
import { filterTemplates, formatTemplateBlock, type DotTemplate } from './templates';
import { setupHello } from './hello/index';
import WHATS_NEW from './whats-new.json';

/** How often to ask the license state whether a check is due. It sends a request only when signed in and due (7 days). */
const PRO_TICK_MS = 6 * 60 * 60 * 1000;
const CACHE_MAX = 64;
const REDRAW_MS = 150;

export interface Drawn {
	plan: Plan;
	layout: Layout;
}

/** The graph text of a block. With a `// file:` line, `fileText` is the text of that vault file and `file` is its path. */
export interface BlockText {
	text: string;
	fileText?: string;
	file: string | null;
	problem: string | null;
}

export default class DotDiagramsPlugin extends Plugin {
	settings: DotDiagramsSettings = { ...DEFAULT_SETTINGS };
	/** GitHub Sponsors Pro state. Created in onload; null before that. */
	pro: SponsorsManager | null = null;
	/** Blocks on screen. A block adds itself when it loads and removes itself when it unloads. */
	readonly blocks = new Set<DotBlock>();
	private cache = new Map<string, Layout>();
	private settingTab: DotDiagramsSettingTab | null = null;
	readonly redrawAll = debounce(() => {
		for (const b of [...this.blocks]) void b.draw();
	}, REDRAW_MS);
	/** Draws the blocks that read a DOT file again, after a file was changed, made, renamed or deleted. */
	private readonly redrawFileBlocks = debounce(() => {
		for (const b of [...this.blocks]) if (b.readsFile) void b.draw();
	}, REDRAW_MS);

	async onload(): Promise<void> {
		// First: "What's new" reads its state before the settings load (packages/hello). It does not wait.
		setupHello(this, WHATS_NEW);
		await this.loadSettings();
		// No request here: a request needs a GitHub sign in first (Settings, Pro, Sign in with GitHub).
		const pro = createGitHubSponsors(this.app, this.manifest.id, SPONSORS, this);
		pro.init();
		this.pro = pro;
		bindPro(pro);
		this.register(pro.onChange(() => this.settingTab?.update()));
		this.register(onProChange(() => this.redrawAll()));
		this.settingTab = new DotDiagramsSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);
		for (const lang of ['dot', 'graphviz']) {
			this.registerMarkdownCodeBlockProcessor(lang, (source, el, ctx) => {
				ctx.addChild(new DotBlock(el, this, source, ctx.sourcePath));
				return Promise.resolve();
			});
		}
		this.registerEvent(this.app.workspace.on('css-change', () => this.redrawAll()));
		this.registerEvent(this.app.vault.on('create', (f) => this.onFileChange(f.path)));
		this.registerEvent(this.app.vault.on('modify', (f) => this.onFileChange(f.path)));
		this.registerEvent(this.app.vault.on('delete', (f) => this.onFileChange(f.path)));
		this.registerEvent(this.app.vault.on('rename', (f, oldPath) => {
			this.onFileChange(f.path);
			this.onFileChange(oldPath);
		}));
		this.addCommand({
			id: 'insert-template',
			name: 'Insert a DOT diagram template',
			editorCallback: (editor: Editor) => this.openTemplatePicker(editor),
		});
		this.addCommand({
			id: 'copy-svg',
			name: 'Copy the diagram at the cursor as SVG',
			editorCheckCallback: (checking: boolean, editor: Editor, ctx: MarkdownView | MarkdownFileInfo) => {
				const block = findBlockAt(editor.getValue(), editor.getCursor().line);
				if (!block) return false;
				if (!checking) void this.copySvg(block.source, ctx.file?.path ?? '');
				return true;
			},
		});
		this.addExportCommand('export-svg', 'Export the diagram at the cursor to SVG', 'svg');
		this.addExportCommand('export-png', 'Export the diagram at the cursor to PNG', 'png');
		this.addExportAllCommand('export-all-svg', 'Export all diagrams in this note to SVG', 'svg');
		this.addExportAllCommand('export-all-png', 'Export all diagrams in this note to PNG', 'png');
		this.app.workspace.onLayoutReady(() => {
			void pro.refresh();
			this.registerInterval(window.setInterval(() => void pro.refresh(), PRO_TICK_MS));
		});
	}

	onunload(): void {
		resetPro();
		this.cache.clear();
		this.blocks.clear();
	}

	async loadSettings(): Promise<void> {
		this.settings = normalizeSettings((await this.loadData()) as Partial<DotDiagramsSettings> | null);
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	private onFileChange(path: string): void {
		if (/\.(?:dot|gv)$/i.test(path)) this.redrawFileBlocks();
	}

	/** The graph text of a block. A `// file: path` line gives the text of that .dot or .gv file of the vault. A bad path gives a problem sentence. */
	async blockText(source: string, sourcePath: string): Promise<BlockText> {
		const ref = parseFileDirective(source);
		if (ref === null) return { text: source, file: null, problem: null };
		const bad = fileProblem(ref);
		if (bad) return { text: source, file: ref, problem: bad };
		const file = this.app.metadataCache.getFirstLinkpathDest(ref, sourcePath) ?? this.app.vault.getFileByPath(normalizePath(ref));
		if (!(file instanceof TFile)) return { text: source, file: ref, problem: `The file "${ref}" is not in this vault.` };
		try {
			const fileText = await this.app.vault.read(file);
			return { text: fileText, fileText, file: file.path, problem: null };
		} catch (e) {
			return { text: source, file: file.path, problem: `Could not read "${file.path}": ${e instanceof Error ? e.message : String(e)}` };
		}
	}

	/** Plan and layout for a block, with the theme colors read at el. Results are cached by engine and final source. */
	async layoutFor(source: string, el: HTMLElement, fileText?: string): Promise<Drawn> {
		const palette = readPalette(el);
		const pro = isPro();
		const plan = makePlan(source, { pro, defaultEngine: this.settings.defaultEngine, defaultPreset: this.settings.defaultPreset, palette, fileText });
		return { plan, layout: await this.cachedLayout(plan, fileText ?? source, pro) };
	}

	private async cachedLayout(plan: Plan, raw: string, pro: boolean): Promise<Layout> {
		const source = graphvizSource(plan, pro);
		const key = `${plan.engine}\u0000${source}`;
		const hit = this.cache.get(key);
		if (hit) return hit;
		const layout = await layoutSvg(source, plan.engine, raw);
		if (this.cache.size >= CACHE_MAX) this.cache.delete(this.cache.keys().next().value as string);
		this.cache.set(key, layout);
		return layout;
	}

	/** SVG text for a file or the clipboard: light colors on white, no note links. Null (with a notice) on an error. */
	async exportSvgText(source: string, sourcePath: string): Promise<string | null> {
		const block = await this.blockText(source, sourcePath);
		if (block.problem) {
			new Notice(`DOT diagram error: ${block.problem}`);
			return null;
		}
		const problem = sizeProblem(block.text, MAX_CHARS, this.settings.maxEdges);
		if (problem) {
			new Notice(`DOT diagram error: ${problem}`);
			return null;
		}
		const pro = isPro();
		const plan = makePlan(source, {
			pro,
			defaultEngine: this.settings.defaultEngine,
			defaultPreset: this.settings.defaultPreset,
			palette: LIGHT_PALETTE,
			links: false,
			background: '#ffffff',
			fileText: block.fileText,
		});
		let layout: Layout;
		try {
			layout = await this.cachedLayout(plan, block.text, pro);
		} catch (e) {
			new Notice(`DOT diagram error: Graphviz did not load: ${e instanceof Error ? e.message : String(e)}`);
			return null;
		}
		if (!layout.svg) {
			new Notice(`DOT diagram error${layout.error?.line ? ` on line ${layout.error.line}` : ''}: ${layout.error?.message ?? 'not drawn'}`);
			return null;
		}
		return layout.svg;
	}

	async copySvg(source: string, sourcePath: string): Promise<void> {
		const svg = await this.exportSvgText(source, sourcePath);
		if (svg === null) return;
		try {
			await navigator.clipboard.writeText(svg);
			new Notice('SVG copied to the clipboard.');
		} catch (e) {
			new Notice(`Could not copy the SVG: ${e instanceof Error ? e.message : String(e)}`);
		}
	}

	static needsPro(what: string, surface = 'notice'): void {
		showUpgradeNotice(`${what} is a Pro feature.`, surface);
	}

	/** Pro: draws the block in light colors and saves it as SVG or PNG in the attachment folder of the note. */
	async exportBlock(source: string, sourcePath: string, kind: 'svg' | 'png', surface = `export-${kind}`, silent = false): Promise<string | null> {
		if (!isPro()) {
			DotDiagramsPlugin.needsPro('Export to SVG and PNG', surface);
			return null;
		}
		const svg = await this.exportSvgText(source, sourcePath);
		if (svg === null) return null;
		try {
			const data = kind === 'svg' ? toArrayBuffer(new TextEncoder().encode(svg)) : await svgToPng(svg, this.settings.exportScale);
			const base = (sourcePath.split('/').pop() ?? 'note').replace(/\.md$/i, '') || 'note';
			const path = await this.app.fileManager.getAvailablePathForAttachment(`${base} diagram.${kind}`, sourcePath);
			const file = await this.app.vault.createBinary(path, data);
			if (!silent) new Notice(`Saved ${file.path}`);
			return file.path;
		} catch (e) {
			new Notice(`Could not export the diagram: ${e instanceof Error ? e.message : String(e)}`);
			return null;
		}
	}

	/** Pro: exports every DOT or Graphviz block in a note to SVG or PNG in the vault attachment folder. */
	async exportNoteDiagrams(file: TFile, kind: 'svg' | 'png'): Promise<string[]> {
		if (!isPro()) {
			DotDiagramsPlugin.needsPro('Export to SVG and PNG', `export-all-${kind}`);
			return [];
		}
		const text = await this.app.vault.read(file);
		const blocks = findAllBlocks(text);
		if (blocks.length === 0) {
			new Notice('This note has no DOT diagrams to export.');
			return [];
		}
		const saved: string[] = [];
		for (const block of blocks) {
			const path = await this.exportBlock(block.source, file.path, kind, `export-all-${kind}`, true);
			if (path) saved.push(path);
		}
		if (saved.length > 0) {
			const label = kind.toUpperCase();
			new Notice(`Saved ${saved.length} ${label} ${saved.length === 1 ? 'diagram' : 'diagrams'} to the attachment folder.`);
		}
		return saved;
	}

	/** Opens a fuzzy picker to insert a starter DOT diagram template at the editor cursor. */
	openTemplatePicker(editor: Editor): void {
		new TemplatePickerModal(this.app, (template) => {
			editor.replaceSelection(formatTemplateBlock(template));
		}).open();
	}

	/** Pro: opens the note of a [[wikilink]] node. A modifier key opens it in a new tab. */
	async openNote(target: string, sourcePath: string, evt: MouseEvent | KeyboardEvent): Promise<void> {
		if (!isPro()) {
			DotDiagramsPlugin.needsPro('Opening a note from a diagram', 'wikilink-node');
			return;
		}
		await this.app.workspace.openLinkText(target, sourcePath, Keymap.isModEvent(evt));
	}

	private addExportCommand(id: string, name: string, kind: 'svg' | 'png'): void {
		this.addCommand({
			id,
			name,
			editorCheckCallback: (checking: boolean, editor: Editor, ctx: MarkdownView | MarkdownFileInfo) => {
				const block = findBlockAt(editor.getValue(), editor.getCursor().line);
				if (!block) return false;
				if (!checking) void this.exportBlock(block.source, ctx.file?.path ?? '', kind, `command-${kind}`);
				return true;
			},
		});
	}

	private addExportAllCommand(id: string, name: string, kind: 'svg' | 'png'): void {
		this.addCommand({
			id,
			name,
			checkCallback: (checking: boolean) => {
				const file = this.app.workspace.getActiveFile();
				if (!file || file.extension !== 'md') return false;
				if (!checking) void this.exportNoteDiagrams(file, kind);
				return true;
			},
		});
	}
}

/** Fuzzy picker for inserting a starter DOT diagram code block. */
export class TemplatePickerModal extends SuggestModal<DotTemplate> {
	constructor(
		app: App,
		private readonly onPick: (template: DotTemplate) => void,
	) {
		super(app);
		this.setPlaceholder('Choose a DOT diagram template');
	}

	getSuggestions(query: string): DotTemplate[] {
		return filterTemplates(query);
	}

	renderSuggestion(template: DotTemplate, el: HTMLElement): void {
		el.createDiv({ text: `${template.name} (${template.engine})` });
		el.createEl('small', { text: template.description, cls: 'dot-diagrams-template-desc' });
	}

	onChooseSuggestion(template: DotTemplate): void {
		this.onPick(template);
	}
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
	return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}
