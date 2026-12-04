import { afterEach, describe, expect, it } from 'vitest';
import { Setting } from 'obsidian';
import { App } from 'obsidian-test-mocks/obsidian';
import {
	PRO_BRAT_CTA_TEXT,
	PRO_SPONSOR_CHECKOUT_URL,
	PRO_VALUE_ACTIVATE_NOTE,
	PRO_VALUE_COMPARE_CTA_TEXT,
	PRO_VALUE_CTA_TEXT,
	PRO_VALUE_HEADLINE,
} from '../src/license/github-obsidian';
import DotDiagramsPlugin from '../src/main';
import { DotDiagramsSettingTab } from '../src/settings';
import { resetPro } from '../src/pro';
import manifest from '../manifest.json';

afterEach(() => resetPro());

function fakePro(active: boolean) {
	return {
		isPro: () => active,
		hasToken: () => active,
		isChecking: () => false,
		getState: () => ({ status: active ? 'pro' : 'signed-out', lastAttemptAt: 0 }),
		onChange: () => () => undefined,
	};
}

describe('ProValueCard CRO in Dot Diagrams settings', () => {
	it('renders the primary $29 lifetime CTA, proFeatures list, compare link, and activation note when free, and hides when Pro', () => {
		const app = App.createConfigured__({ files: { 'a.md': '' } });
		const plugin = new DotDiagramsPlugin(app as never, manifest as never);
		const tab = new DotDiagramsSettingTab(app as never, plugin);
		const row = tab.getSettingDefinitions().find((item) => 'name' in item && item.name === 'Pro catalog value');
		expect(row).toBeDefined();
		if (!row || !('render' in row) || !row.render || !('visible' in row) || !row.visible) {
			throw new Error('Missing Pro value card row');
		}
		expect(row.visible()).toBe(true);
		const setting = new Setting(document.createElement('div'));
		row.render(setting, {} as never);

		expect(setting.settingEl.textContent).toContain(PRO_VALUE_HEADLINE);
		const primaryCta = setting.settingEl.querySelector<HTMLAnchorElement>('a.pf-pro-value-card-cta-primary');
		expect(primaryCta?.getAttribute('href')).toBe(PRO_SPONSOR_CHECKOUT_URL);
		expect(primaryCta?.getAttribute('href')).toContain('tier_id=690565');
		expect(primaryCta?.textContent).toBe(PRO_VALUE_CTA_TEXT);

		const compareLink = setting.settingEl.querySelector<HTMLAnchorElement>('a.pf-pro-value-card-cta');
		expect(compareLink?.getAttribute('href')).toBe('https://notemods.com/pro/go?p=dot-diagrams&s=settings');
		expect(compareLink?.textContent).toBe(PRO_VALUE_COMPARE_CTA_TEXT);

		const bratLink = setting.settingEl.querySelector<HTMLAnchorElement>('a.pf-pro-value-card-brat');
		expect(bratLink?.textContent).toBe(PRO_BRAT_CTA_TEXT);

		const features = Array.from(setting.settingEl.querySelectorAll<HTMLLIElement>('ul.pf-pro-value-card-features li'));
		expect(features).toHaveLength(3);
		expect(features.map((li) => li.textContent).join(' ')).toContain('Graphviz');

		const activateNote = setting.settingEl.querySelector<HTMLParagraphElement>('p.pf-pro-value-card-activate');
		expect(activateNote?.textContent).toBe(PRO_VALUE_ACTIVATE_NOTE);

		plugin.pro = fakePro(true) as never;
		expect(row.visible()).toBe(false);
	});
});
