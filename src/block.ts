import { MarkdownRenderChild, setIcon } from 'obsidian';
import { MAX_CHARS } from './settings';
import { ALIGNS, excerptLine, hrefTarget, sizeProblem, viewOptions, type DotError, type ViewOptions } from './dot';
import { isPro, proGoUrl } from './pro';
import { countNodes, parseSvg, sanitizeSvg } from './render';
import type DotDiagramsPlugin from './main';

const XLINK_NS = 'http://www.w3.org/1999/xlink';

/** One rendered ```dot or ```graphviz block. It draws itself, and again when the theme, the settings or the Pro state change. */
export class DotBlock extends MarkdownRenderChild {
	private token = 0;
	/** Node count of the diagram on screen. The end-to-end test reads it. */
	nodes = 0;
	/** True when the block has a `// file:` line, so a change of a DOT file draws it again. */
	readsFile = false;

	constructor(
		containerEl: HTMLElement,
		private readonly plugin: DotDiagramsPlugin,
		readonly source: string,
		private readonly sourcePath: string,
	) {
		super(containerEl);
	}

	onload(): void {
		this.plugin.blocks.add(this);
		this.containerEl.classList.add('dot-diagrams');
		this.containerEl.setAttribute('role', 'figure');
		this.containerEl.setAttribute('aria-label', 'DOT diagram');
		this.registerDomEvent(this.containerEl, 'click', (evt) => this.onClick(evt));
		this.registerDomEvent(this.containerEl, 'keydown', (evt) => this.onKeydown(evt));
		void this.draw();
	}

	onunload(): void {
		this.token++;
		this.plugin.blocks.delete(this);
	}

	async draw(): Promise<void> {
		const mine = ++this.token;
		const el = this.containerEl;
		const block = await this.plugin.blockText(this.source, this.sourcePath);
		if (mine !== this.token) return;
		this.readsFile = block.file !== null;
		if (block.problem) return this.showError(null, block.problem, block.text);
		if (block.text.trim() === '') return this.showMessage(block.file === null ? 'This DOT block is empty. Write a graph, for example: digraph { a -> b }' : `The file ${block.file} is empty.`);
		const problem = sizeProblem(block.text, MAX_CHARS, this.plugin.settings.maxEdges);
		if (problem) return this.showError(null, problem, block.text);
		if (!el.querySelector('svg')) this.showMessage('Drawing the diagram...');
		let result;
		try {
			result = await this.plugin.layoutFor(this.source, el, block.fileText);
		} catch (e) {
			if (mine === this.token) this.showError(null, `Graphviz did not load: ${e instanceof Error ? e.message : String(e)}`, block.text);
			return;
		}
		if (mine !== this.token) return;
		if (!result.layout.svg) return this.showError(result.layout.error, '', block.text, block.fileText === undefined ? null : block.file);
		const svg = parseSvg(result.layout.svg, el.doc);
		if (!svg) return this.showError(null, 'Graphviz returned something that is not an SVG.');
		sanitizeSvg(svg, isPro());
		const { defaultWidth, defaultAlign } = this.plugin.settings;
		const view = viewOptions(this.source, block.fileText, { width: defaultWidth, align: defaultAlign });
		el.empty();
		this.applyView(view);
		this.addToolbar(el);
		el.appendChild(svg);
		this.nodes = countNodes(svg);
		for (const note of [...result.plan.notes, ...view.notes]) el.createDiv({ cls: 'dot-diagrams-note', text: note });
		if (!isPro() && result.plan.notes.some((n) => n.includes('Pro feature'))) {
			const card = el.createDiv({ cls: 'dot-diagrams-pro-card' });
			card.createSpan({ text: 'Unlock SVG and PNG export to your vault, Pro layouts, presets, and clickable note nodes. ' });
			card.createEl('a', {
				cls: 'dot-diagrams-pro-link',
				text: 'Get Pro',
				href: proGoUrl('block-card'),
				attr: { target: '_blank', rel: 'noopener' },
			});
		}
	}

	/** Width and alignment of the diagram: classes on the block, and the CSS variable --dot-diagrams-width for a percent or pixel width. */
	private applyView(view: ViewOptions): void {
		const el = this.containerEl;
		const sized = view.width !== 'fit' && view.width !== 'natural';
		el.toggleClass('dot-diagrams-natural', view.width === 'natural');
		el.toggleClass('dot-diagrams-sized', sized);
		el.setCssProps({ '--dot-diagrams-width': sized ? view.width : '' });
		for (const a of ALIGNS) el.toggleClass(`dot-diagrams-align-${a}`, a === view.align);
	}

	private showMessage(text: string): void {
		this.nodes = 0;
		this.containerEl.empty();
		this.containerEl.createDiv({ cls: 'dot-diagrams-status', text, attr: { role: 'status', 'aria-live': 'polite' } });
	}

	/** `code` is the text that the line number points into: the block, or the DOT file when `file` is set. */
	private showError(err: DotError | null, text: string, code: string = this.source, file: string | null = null): void {
		this.nodes = 0;
		const el = this.containerEl;
		el.empty();
		const box = el.createDiv({ cls: 'dot-diagrams-error', attr: { role: 'alert' } });
		const line = err?.line ?? null;
		const where = file === null ? '' : ` in ${file}`;
		box.createDiv({ cls: 'dot-diagrams-error-title', text: line === null ? `DOT diagram error${where}` : `DOT diagram error on line ${line}${where}` });
		box.createDiv({ cls: 'dot-diagrams-error-message', text: err?.message ?? text });
		const excerpt = excerptLine(code, line);
		if (excerpt) box.createEl('code', { cls: 'dot-diagrams-error-code', text: `${line ?? ''}: ${excerpt}` });
	}

	private addToolbar(el: HTMLElement): void {
		if (!this.plugin.settings.showToolbar) return;
		const bar = el.createDiv({ cls: 'dot-diagrams-toolbar', attr: { role: 'toolbar', 'aria-label': 'DOT diagram actions' } });
		this.addButton(bar, 'copy', 'copy', 'Copy SVG', () => this.plugin.copySvg(this.source, this.sourcePath));
		this.addButton(bar, 'download', 'export-svg', 'Export SVG to the vault (Pro)', () => this.plugin.exportBlock(this.source, this.sourcePath, 'svg', 'toolbar-svg'));
		this.addButton(bar, 'image', 'export-png', 'Export PNG to the vault (Pro)', () => this.plugin.exportBlock(this.source, this.sourcePath, 'png', 'toolbar-png'));
	}

	private addButton(bar: HTMLElement, icon: string, action: string, label: string, run: () => Promise<unknown>): void {
		const b = bar.createEl('button', { cls: 'clickable-icon dot-diagrams-button', attr: { type: 'button', 'aria-label': label, 'data-action': action } });
		setIcon(b, icon);
		this.registerDomEvent(b, 'click', (evt) => {
			evt.preventDefault();
			evt.stopPropagation();
			void run();
		});
	}

	private onClick(evt: MouseEvent): void {
		const target = evt.target;
		if (!(target instanceof Element)) return;
		const a = target.closest('a');
		if (!a || !this.containerEl.contains(a)) return;
		this.activateLink(a, evt);
	}

	private onKeydown(evt: KeyboardEvent): void {
		if (evt.key !== 'Enter' && evt.key !== ' ') return;
		const target = evt.target;
		if (!(target instanceof Element)) return;
		const a = target.closest('svg a');
		if (!a || !this.containerEl.contains(a)) return;
		this.activateLink(a, evt);
	}

	private activateLink(a: Element, evt: MouseEvent | KeyboardEvent): void {
		evt.preventDefault();
		evt.stopPropagation();
		const href = (a.getAttributeNS(XLINK_NS, 'href') ?? a.getAttribute('href') ?? '').trim();
		const note = hrefTarget(href);
		if (note !== null) void this.plugin.openNote(note, this.sourcePath, evt);
		else if (/^https?:\/\//i.test(href)) this.containerEl.win.open(href, '_blank', 'noopener');
	}
}
