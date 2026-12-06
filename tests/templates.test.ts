import { describe, expect, it, vi } from 'vitest';
import { App } from 'obsidian-test-mocks/obsidian';
import DotDiagramsPlugin, { TemplatePickerModal } from '../src/main';
import { DOT_TEMPLATES, filterTemplates, formatTemplateBlock, type DotTemplate } from '../src/templates';
import { FREE_ENGINES, LIGHT_PALETTE, graphvizSource, plan as makePlan } from '../src/dot';
import { layoutSvg } from '../src/render';
import manifest from '../manifest.json';

describe('DOT_TEMPLATES catalog and helpers', () => {
	it('provides unique templates using free layout engines', () => {
		expect(DOT_TEMPLATES.length).toBeGreaterThanOrEqual(5);
		const ids = new Set(DOT_TEMPLATES.map((t) => t.id));
		expect(ids.size).toBe(DOT_TEMPLATES.length);
		for (const t of DOT_TEMPLATES) {
			expect(t.name.trim().length).toBeGreaterThan(0);
			expect(t.description.trim().length).toBeGreaterThan(0);
			expect(t.source.trim().length).toBeGreaterThan(0);
			expect(FREE_ENGINES.includes(t.engine)).toBe(true);
		}
	});

	it('filters templates by name, description, engine, or id case-insensitively', () => {
		expect(filterTemplates('')).toHaveLength(DOT_TEMPLATES.length);
		expect(filterTemplates('   ')).toHaveLength(DOT_TEMPLATES.length);
		expect(filterTemplates('FLOWCHART').map((t) => t.id)).toEqual(['flowchart']);
		expect(filterTemplates('neato').map((t) => t.id)).toEqual(['network']);
		expect(filterTemplates('clusters').map((t) => t.id)).toEqual(['architecture']);
		expect(filterTemplates('er-diagram').map((t) => t.id)).toEqual(['er-diagram']);
		expect(filterTemplates('nonexistent-xyz')).toEqual([]);
	});

	it('formats a template as a fenced dot code block', () => {
		const sample: DotTemplate = {
			id: 'mini',
			name: 'Mini',
			description: 'Small test graph',
			engine: 'dot',
			source: 'digraph { a -> b }',
		};
		expect(formatTemplateBlock(sample)).toBe('```dot\ndigraph { a -> b }\n```\n');
	});

	it('every starter template renders cleanly to SVG with Graphviz', async () => {
		for (const t of DOT_TEMPLATES) {
			const p = makePlan(t.source, {
				pro: false,
				defaultEngine: 'dot',
				defaultPreset: '',
				palette: LIGHT_PALETTE,
			});
			expect(p.engine).toBe(t.engine);
			expect(p.notes).toEqual([]);
			const layout = await layoutSvg(graphvizSource(p, false), p.engine, t.source);
			expect(layout.error).toBeNull();
			expect(layout.svg).toContain('<svg');
		}
	});
});

describe('TemplatePickerModal and plugin commands', () => {
	it('renders template name, engine, and description and calls onPick', () => {
		const app = App.createConfigured__({ files: {} });
		const picked: DotTemplate[] = [];
		const modal = new TemplatePickerModal(app as never, (t) => picked.push(t));
		const suggestions = modal.getSuggestions('state');
		expect(suggestions.map((t) => t.id)).toEqual(['state-machine']);

		const el = document.createElement('div');
		modal.renderSuggestion(suggestions[0]!, el);
		expect(el.textContent).toContain('State machine (dot)');
		expect(el.textContent).toContain(suggestions[0]!.description);

		modal.onChooseSuggestion(suggestions[0]!);
		expect(picked).toEqual([suggestions[0]]);
	});

	it('openTemplatePicker inserts the chosen template block into the editor', () => {
		const app = App.createConfigured__({ files: {} });
		const plugin = new DotDiagramsPlugin(app as never, manifest as never);
		const inserted: string[] = [];
		const editor = { replaceSelection: (text: string) => inserted.push(text) };

		let opened: TemplatePickerModal | null = null;
		const origOpen = TemplatePickerModal.prototype.open;
		TemplatePickerModal.prototype.open = function openStub() {
			opened = this;
		};
		try {
			plugin.openTemplatePicker(editor as never);
			expect(opened).not.toBeNull();
			const first = opened!.getSuggestions('flowchart')[0]!;
			opened!.onChooseSuggestion(first);
			expect(inserted).toEqual([formatTemplateBlock(first)]);
		} finally {
			TemplatePickerModal.prototype.open = origOpen;
		}
	});

	it('registers insert-template and copy-svg commands on load', async () => {
		const app = App.createConfigured__({ files: { 'note.md': '```dot\ndigraph { a -> b }\n```\n' } });
		const plugin = new DotDiagramsPlugin(app as never, manifest as never);
		await plugin.onload();
		try {
			const cmds = (plugin as unknown as { commands__: Map<string, { editorCheckCallback?: (checking: boolean, editor: unknown, ctx: unknown) => boolean; editorCallback?: (editor: unknown) => void }> }).commands__;
			expect(cmds.has('insert-template')).toBe(true);
			expect(cmds.has('copy-svg')).toBe(true);

			const copyCmd = cmds.get('copy-svg')!;
			const editorInside = { getValue: () => '```dot\ndigraph { a -> b }\n```', getCursor: () => ({ line: 1 }) };
			const editorOutside = { getValue: () => 'plain text\n```dot\ndigraph { a -> b }\n```', getCursor: () => ({ line: 0 }) };
			expect(copyCmd.editorCheckCallback?.(true, editorOutside, { file: { path: 'note.md' } })).toBe(false);
			expect(copyCmd.editorCheckCallback?.(true, editorInside, { file: { path: 'note.md' } })).toBe(true);

			const spy = vi.spyOn(plugin, 'copySvg').mockResolvedValue();
			expect(copyCmd.editorCheckCallback?.(false, editorInside, { file: { path: 'note.md' } })).toBe(true);
			expect(spy).toHaveBeenCalledWith('digraph { a -> b }', 'note.md');
		} finally {
			plugin.onunload();
		}
	});
});
