import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from 'obsidian-test-mocks/obsidian';
import { DotBlock } from '../src/block';
import DotDiagramsPlugin from '../src/main';
import { findAllBlocks } from '../src/dot';
import { PRO_UI, SPONSORS, bindPro, isPro, onProChange, proGoUrl, resetPro } from '../src/pro';
import { DEFAULT_SETTINGS, MAX_EDGES_MAX, MAX_EDGES_MIN, normalizeSettings } from '../src/settings';
import manifest from '../manifest.json';

afterEach(() => resetPro());

/** A stand-in for the SponsorsManager: only isPro and onChange, which the facade uses. */
function fakeManager(start: boolean) {
	let pro = start;
	const fns = new Set<() => void>();
	return {
		isPro: () => pro,
		onChange: (fn: () => void) => {
			fns.add(fn);
			return () => fns.delete(fn);
		},
		set(v: boolean) {
			pro = v;
			for (const fn of fns) fn();
		},
		listeners: () => fns.size,
	};
}

describe('settings', () => {
	it('loads with default settings against an in-memory vault', async () => {
		const app = App.createConfigured__({ files: { 'notes/a.md': '# Hello world' } });
		const plugin = new DotDiagramsPlugin(app as never, manifest as never);
		await plugin.loadSettings();
		expect(plugin.settings).toEqual(DEFAULT_SETTINGS);
		expect(isPro()).toBe(false);
	});

	it('repairs bad saved settings', () => {
		expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
		expect(normalizeSettings({ defaultEngine: 'bogus' as never, defaultPreset: 'neon', maxEdges: 'x' as never, showToolbar: 1 as never, exportScale: NaN })).toEqual(DEFAULT_SETTINGS);
	});

	it('clamps numbers and keeps good values', () => {
		expect(normalizeSettings({ maxEdges: 1 }).maxEdges).toBe(MAX_EDGES_MIN);
		expect(normalizeSettings({ maxEdges: 9e9 }).maxEdges).toBe(MAX_EDGES_MAX);
		expect(normalizeSettings({ exportScale: 9 }).exportScale).toBe(4);
		expect(normalizeSettings({ exportScale: 0 }).exportScale).toBe(1);
		expect(normalizeSettings({ defaultEngine: 'circo', defaultPreset: 'mono', showToolbar: false, maxEdges: 123.4 })).toMatchObject({ defaultEngine: 'circo', defaultPreset: 'mono', showToolbar: false, maxEdges: 123 });
	});
});

describe('pro facade', () => {
	it('is off with no manager', () => {
		expect(isPro()).toBe(false);
	});

	it('follows the GitHub Sponsors manager and tells listeners on each change', () => {
		const m = fakeManager(false);
		bindPro(m as never);
		const cb = vi.fn();
		const off = onProChange(cb);
		m.set(true);
		expect(isPro()).toBe(true);
		expect(cb).toHaveBeenCalledTimes(1);
		off();
		m.set(false);
		expect(cb).toHaveBeenCalledTimes(1);
		expect(isPro()).toBe(false);
	});

	it('reset unbinds the manager', () => {
		const m = fakeManager(true);
		bindPro(m as never);
		expect(m.listeners()).toBe(1);
		resetPro();
		expect(m.listeners()).toBe(0);
		expect(isPro()).toBe(false);
	});

	it('the sponsor terms match product.yaml', () => {
		expect(SPONSORS).toMatchObject({ clientId: 'Ov23lic5UPGPZqhBlBGg', sponsorLogin: 'theluckystrike', minMonthlyUsd: 5, oneTimeUsd: 15, scope: 'read:user' });
		expect(PRO_UI.priceText).toBe('Sponsor $29 once or $9 a month. When you have paid $29 in total, Pro stays on.');
	});
});

describe('plugin', () => {
	it('registers the dot and graphviz code block processors and the export commands', async () => {
		const app = App.createConfigured__({ files: {} });
		const plugin = new DotDiagramsPlugin(app as never, manifest as never);
		const langs: string[] = [];
		plugin.registerMarkdownCodeBlockProcessor = ((lang: string) => {
			langs.push(lang);
			return {};
		}) as never;
		const ids: string[] = [];
		plugin.addCommand = ((c: { id: string }) => {
			ids.push(c.id);
			return c;
		}) as never;
		await plugin.onload();
		expect(langs).toEqual(['dot', 'graphviz']);
		expect(ids).toEqual(['show-whats-new', 'send-feedback', 'insert-template', 'copy-svg', 'export-svg', 'export-png', 'export-all-svg', 'export-all-png']);
		plugin.onunload();
	});

	it('builds measured /pro/go upgrade URLs for each surface', () => {
		expect(proGoUrl('toolbar-svg')).toBe('https://notemods.com/pro/go?p=dot-diagrams&s=toolbar-svg');
		expect(proGoUrl('block-card')).toBe('https://notemods.com/pro/go?p=dot-diagrams&s=block-card');
	});

	it('finds all dot and graphviz blocks in a note and exports them in Pro mode', async () => {
		const note = ['# Diagrams', '', '```dot', 'digraph { a -> b }', '```', '', '```ts', 'const x = 1;', '```', '', '```graphviz', 'graph { c -- d }', '```'].join('\n');
		expect(findAllBlocks(note).map((b) => b.lang)).toEqual(['dot', 'graphviz']);

		const app = App.createConfigured__({ files: { 'Diagrams/multi.md': note } });
		let n = 0;
		const created: { path: string; bytes: number }[] = [];
		(app as unknown as { fileManager: { getAvailablePathForAttachment(name: string): Promise<string> } }).fileManager = {
			getAvailablePathForAttachment: (name: string) => Promise.resolve(`attachments/${++n}-${name}`),
		};
		(app.vault as unknown as { createBinary(path: string, data: ArrayBuffer): Promise<{ path: string }> }).createBinary = (path: string, data: ArrayBuffer) => {
			created.push({ path, bytes: data.byteLength });
			return Promise.resolve({ path });
		};
		const plugin = new DotDiagramsPlugin(app as never, manifest as never);
		const file = app.vault.getFileByPath('Diagrams/multi.md')!;

		expect(await plugin.exportNoteDiagrams(file, 'svg')).toEqual([]);
		expect(created.length).toBe(0);

		bindPro(fakeManager(true) as never);
		const saved = await plugin.exportNoteDiagrams(file, 'svg');
		expect(saved).toEqual(['attachments/1-multi diagram.svg', 'attachments/2-multi diagram.svg']);
		expect(created.length).toBe(2);
		expect(created.every((c) => c.bytes > 50)).toBe(true);
	});

	it('refuses export and note opening without Pro, with a notice and no file', async () => {
		const app = App.createConfigured__({ files: {} });
		const plugin = new DotDiagramsPlugin(app as never, manifest as never);
		expect(await plugin.exportBlock('digraph { a -> b }', 'n.md', 'svg')).toBeNull();
		await plugin.openNote('Home', 'n.md', new MouseEvent('click'));
		expect(app.vault.getFiles().length).toBe(0);
	});

	it('copies a diagram as SVG, and a clipboard failure does not reject', async () => {
		const app = App.createConfigured__({ files: {} });
		const plugin = new DotDiagramsPlugin(app as never, manifest as never);
		const writeText = vi.fn(() => Promise.resolve());
		vi.stubGlobal('navigator', { clipboard: { writeText } });
		try {
			await plugin.copySvg('digraph { a -> b }', 'n.md');
			expect(writeText).toHaveBeenCalledTimes(1);
			expect(String(writeText.mock.calls[0])).toContain('<svg');
			writeText.mockImplementation(() => Promise.reject(new Error('Write permission denied.')));
			await expect(plugin.copySvg('digraph { a -> b }', 'n.md')).resolves.toBeUndefined();
		} finally {
			vi.unstubAllGlobals();
		}
	});

	describe('blockText', () => {
		const load = async (files: Record<string, string>) => {
			const app = App.createConfigured__({ files });
			const plugin = new DotDiagramsPlugin(app as never, manifest as never);
			return plugin;
		};

		it('gives the block text when there is no file line', async () => {
			const plugin = await load({});
			expect(await plugin.blockText('digraph { a -> b }', 'n.md')).toEqual({ text: 'digraph { a -> b }', file: null, problem: null });
		});

		it('reads a file by its path and by its name', async () => {
			const plugin = await load({ 'graphs/build.dot': 'digraph B { a -> b }', 'n.md': '' });
			const byPath = await plugin.blockText('// file: graphs/build.dot', 'n.md');
			expect(byPath).toMatchObject({ text: 'digraph B { a -> b }', fileText: 'digraph B { a -> b }', file: 'graphs/build.dot', problem: null });
			const byLink = await plugin.blockText('// file: [[graphs/build.dot]]', 'n.md');
			expect(byLink.fileText).toBe('digraph B { a -> b }');
		});

		it('finds a file in a folder by its bare name, as a link does', async () => {
			const plugin = await load({ 'graphs/build.gv': 'graph G { a -- b }', 'n.md': '' });
			const r = await plugin.blockText('// file: build.gv', 'n.md');
			expect(r).toMatchObject({ fileText: 'graph G { a -- b }', file: 'graphs/build.gv', problem: null });
		});

		it('keeps the graph of a block that has its own graph and a file comment', async () => {
			const plugin = await load({ 'graphs/build.dot': 'digraph B { a -> b }', 'n.md': '' });
			const src = '// file: graphs/build.dot\ndigraph { x -> y }';
			expect(await plugin.blockText(src, 'n.md')).toEqual({ text: src, file: null, problem: null });
		});

		it('says so when the file is not in the vault', async () => {
			const plugin = await load({ 'n.md': '' });
			const r = await plugin.blockText('// file: missing.dot', 'n.md');
			expect(r.problem).toBe('The file "missing.dot" is not in this vault.');
			expect(r.fileText).toBeUndefined();
			expect(r.file).toBe('missing.dot');
		});

		it('refuses a file that is not .dot or .gv, even when it exists', async () => {
			const plugin = await load({ 'notes/secret.md': 'private text', 'n.md': '' });
			const r = await plugin.blockText('// file: notes/secret.md', 'n.md');
			expect(r.problem).toMatch(/not a DOT file/);
			expect(r.fileText).toBeUndefined();
		});

		it('does not read a path outside the vault', async () => {
			const plugin = await load({ 'n.md': '' });
			const r = await plugin.blockText('// file: ../../etc/hosts.dot', 'n.md');
			expect(r.problem).toMatch(/not in this vault/);
		});
	});
});

describe('export size limits', () => {
 it('rejects a graph over the edge limit before layout', async () => {
  const app = App.createConfigured__({ files: {} });
  const plugin = new DotDiagramsPlugin(app as never, manifest as never);
  const raw = 'digraph { ' + Array.from({ length: 302 }, (_, i) => `n${i}`).join(' -> ') + ' }';
  expect(await plugin.exportSvgText(raw, 'note.md')).toBeNull();
 });
 it('rejects a vault DOT file over the character limit', async () => {
  const app = App.createConfigured__({ files: { 'large.dot': ' '.repeat(300001) } });
  const plugin = new DotDiagramsPlugin(app as never, manifest as never);
  expect(await plugin.exportSvgText('// file: large.dot', 'note.md')).toBeNull();
 });
});

describe('DotBlock accessibility', () => {
	it('sets figure, toolbar, and button accessibility attributes on rendered diagrams', async () => {
		const app = App.createConfigured__({ files: {} });
		const plugin = new DotDiagramsPlugin(app as never, manifest as never);
		const el = createDiv();
		const block = new DotBlock(el, plugin, 'digraph { a -> b }', 'note.md');
		block.onload();
		await block.draw();
		expect(el.getAttribute('role')).toBe('figure');
		expect(el.getAttribute('aria-label')).toBe('DOT diagram');
		const toolbar = el.querySelector('.dot-diagrams-toolbar');
		expect(toolbar?.getAttribute('role')).toBe('toolbar');
		expect(toolbar?.getAttribute('aria-label')).toBe('DOT diagram actions');
		const buttons = Array.from(el.querySelectorAll<HTMLButtonElement>('.dot-diagrams-button'));
		expect(buttons).toHaveLength(3);
		expect(buttons.every((b) => b.getAttribute('type') === 'button')).toBe(true);
		expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
			'Copy SVG',
			'Export SVG to the vault (Pro)',
			'Export PNG to the vault (Pro)',
		]);
		block.onunload();
	});

	it('marks empty-state status and syntax error boxes with ARIA live roles', async () => {
		const app = App.createConfigured__({ files: {} });
		const plugin = new DotDiagramsPlugin(app as never, manifest as never);

		const emptyEl = createDiv();
		const emptyBlock = new DotBlock(emptyEl, plugin, '   ', 'note.md');
		await emptyBlock.draw();
		const status = emptyEl.querySelector('.dot-diagrams-status');
		expect(status?.getAttribute('role')).toBe('status');
		expect(status?.getAttribute('aria-live')).toBe('polite');

		const errorEl = createDiv();
		const errorBlock = new DotBlock(errorEl, plugin, 'digraph { a -> }', 'note.md');
		await errorBlock.draw();
		const alertBox = errorEl.querySelector('.dot-diagrams-error');
		expect(alertBox?.getAttribute('role')).toBe('alert');
	});

	it('makes SVG diagram links keyboard-focusable and activates them on Enter and Space', async () => {
		const app = App.createConfigured__({ files: {} });
		const plugin = new DotDiagramsPlugin(app as never, manifest as never);
		bindPro(fakeManager(true) as never);
		const openNoteSpy = vi.spyOn(plugin, 'openNote').mockResolvedValue();
		const el = createDiv();
		const block = new DotBlock(el, plugin, 'digraph { "[[TargetNote]]" -> b }', 'note.md');
		block.onload();
		await block.draw();
		const link = el.querySelector('svg a.dot-diagrams-link');
		expect(link).not.toBeNull();
		expect(link?.getAttribute('tabindex')).toBe('0');
		expect(link?.getAttribute('role')).toBe('link');

		link?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
		link?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
		link?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
		expect(openNoteSpy).toHaveBeenCalledTimes(2);
		expect(openNoteSpy).toHaveBeenCalledWith('TargetNote', 'note.md', expect.any(KeyboardEvent));
		block.onunload();
	});
});
