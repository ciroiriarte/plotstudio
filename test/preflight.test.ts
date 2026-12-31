import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyCommand, emptyDoc, type Command, type NewObject } from '../src/core/commands';
import { LANGS, type Lang } from '../src/core/i18n';
import { shown, type Text } from '../src/core/i18n/message';
import { findPlotter } from '../src/core/machines';
import { preflight, type Issue } from '../src/core/preflight';
import type { Doc, JobSetup } from '../src/core/types';
import { inUnit } from '../src/core/units';

const run = (d: Doc, ...c: Command[]) => c.reduce((x, q) => applyCommand(x, q, { layoutText: () => [] }).doc, d);
/** A rectangle by its top left corner */
const rect = (x: number, y: number, w: number, h: number): Command => ({ type: 'add', objects: [{ type: 'shape', shape: { kind: 'rect', w, h, radius: 0 }, matrix: [1, 0, 0, 1, x + w / 2, y + h / 2] } as NewObject] });
const job = (patch: Partial<JobSetup>): Command => ({ type: 'job', patch });
const pen = (tool?: 1 | 2): Command => ({ type: 'layer.update', id: emptyDoc().layers[0].id, patch: { action: 'pen', ...(tool && { settings: { tool } }) } });
const find = (l: Issue[], id: string) => { const i = l.find((x) => x.id === id); if (!i) throw new Error(`${id}: ${l.map((x) => x.id)}`); return i; };
const all = (x: Text) => LANGS.map((l) => shown(l, x));

describe('what the check before cutting says', () => {
  it('has an ID everywhere', () => {
    expect(readFileSync('src/core/preflight.ts', 'utf8')).not.toMatch(/\bde: ?['`]/);
    for (const i of [...preflight(emptyDoc()), ...preflight(run(emptyDoc(), rect(-5, 10, 20, 20)))]) { expect(i.text.msg?.id).toMatch(/^check\./); if (i.fix) expect(i.fix.label.msg?.id).toMatch(/^fix\./); }
  });
  it.each<[string, string, Command[], { machine?: string; tools?: string[]; offset?: { x: number; y: number } }?]>([
    ['place', 'place.scrap', [rect(100, 100, 20, 20), job({ scrap: { x: 0, y: 0, w: 60, h: 60 } })]],
    ['place', 'place.scrapShape', [rect(200, 200, 60, 60), job({ scrap: { x: 11, y: 11, w: 90, h: 25, shape: [[[11, 11], [101, 11], [11, 36]]] } })]],
    ['place', 'place.mat', [rect(100, 283, 20, 20), job({ colorMarks: true, media: { w: 240, h: 320 } })]],
    ['place', 'place.matRoom', [rect(100, 3, 20, 310), job({ colorMarks: true, media: { w: 240, h: 320 } })]],
    ['place', 'place.material', [rect(0, 0, 20, 20), job({ colorMarks: true })]],
    ['place', 'place.materialRoom', [rect(0, 0, 300, 300), job({ colorMarks: true })]],
    ['reach', 'check.reachOffset', [rect(0, 0, 20, 20)], { offset: { x: -3, y: -1 } }],
    ['reach', 'check.bladeOffMat', [rect(10, 290, 20, 20), job({ media: { w: 240, h: 320 } })]],
    ['reach', 'check.penOffMat', [rect(10, 290, 20, 20), pen(), job({ media: { w: 240, h: 320 } })]],
    ['pen', 'check.insertPen', [rect(10, 10, 20, 20), pen()], { machine: 'portrait4' }],
    ['pen', 'check.insertPenLeft', [rect(10, 10, 20, 20), pen(1)]],
    ['pen', 'check.insertPenRight', [rect(10, 10, 20, 20), pen(2)]],
    ['holder-empty', 'check.noBladeLeft', [rect(10, 10, 20, 20)], { tools: ['empty', 'empty'] }],
    ['holder-empty', 'check.noBlade', [rect(10, 10, 20, 20)], { machine: 'portrait4', tools: ['empty'] }],
  ])('%s says %s', (issue, id, steps, o = {}) => {
    expect(find(preflight(run(emptyDoc(), ...steps), [], o.tools?.[0] ?? null, o.offset, null, findPlotter(o.machine), o.tools), issue).text.msg?.id).toBe(id);
  });
  it('says what is needed and what is there as one sentence, in every language and unit', () => {
    const d = run(emptyDoc(), rect(10, 10, 85, 60), job({ weedBox: true, scrap: { x: 0, y: 0, w: 40, h: 50 } })), { text } = find(preflight(d), 'place');
    expect(text.msg?.id).toBe('place.scrapRoom');
    expect(new Set(all(text)).size).toBe(4);
    expect(shown('es', text)).toMatch(/^El corte no queda entero sobre el sobrante\. El diseño necesita 8,9 × 6,4 cm y solo hay 4 × 5 cm\.$/);
    for (const l of LANGS) expect(inUnit(shown(l, text), 'in', l)).not.toMatch(/\bcm\b/);
    expect(find(preflight(run(d, job({ colorMarks: true }))), 'place').text.msg?.id).toBe('place.scrapRoomCrosses');
  });
  it('counts one object and several', () => {
    const one = run(emptyDoc(), rect(10, 10, 20, 20), rect(10, 10, 20, 20)), said = (d: Doc, l: Lang) => shown(l, find(preflight(d), 'duplicate').text);
    expect(LANGS.map((l) => said(one, l))).toEqual(expect.arrayContaining(['One object is an exact duplicate and would be cut twice.', 'Un objeto es un duplicado exacto y se cortaría dos veces.']));
    expect(said(run(one, rect(10, 10, 20, 20)), 'es')).toBe('2 objetos son duplicados exactos y se cortarían dos veces.');
  });
  it('names a mat in centimetres with the decimal sign of the language', () => {
    const d = run(emptyDoc(), rect(10, 10, 20, 20)), i = find(preflight(d, [], null, undefined, null, findPlotter('portrait4'), [], 'cm'), 'mat-model');
    expect(shown('es', i.text)).toBe('La base de corte de 30,5 × 30,5 cm no cabe en la Portrait 4.');
    expect(shown('fr', i.fix!.label)).toBe('Utiliser le tapis 21,6 × 30,5 cm (A4)');
    expect(shown('en', i.fix!.label)).toBe('Use the 21.6 × 30.5 cm (A4) mat');
  });
  it('names the mat of a repair in the unit picked for mats', () => {
    const d = run(emptyDoc(), rect(10, 10, 20, 20), job({ mat: 'none', materialId: 'cardstock' })), at = (unit: 'in' | 'cm') => shown('es', find(preflight(d, [], null, undefined, null, undefined, [], unit), 'mat').fix!.label);
    expect([at('in'), at('cm')]).toEqual(['Usar la base de corte de 12 × 12″', 'Usar la base de corte de 30,5 × 30,5 cm']);
  });
  it('counts colours, not layers', () => {
    const layers = ['#d01010', '#10a040', '#10A040'].map((color, i) => ({ ...emptyDoc().layers[0], id: `l${i}`, color })), d = { ...emptyDoc(), layers };
    const full = layers.reduce((x, l, i) => run(x, { type: 'add', objects: [{ type: 'shape', layerId: l.id, shape: { kind: 'rect', w: 20, h: 20, radius: 0 }, matrix: [1, 0, 0, 1, 30 + 40 * i, 30] } as NewObject] }), d);
    expect(find(preflight(full), 'colors').text.en).toMatch(/^The design has 2 colours,/);
  });
  it('tells the holders apart', () => {
    const d = run(emptyDoc(), rect(10, 10, 20, 20)), at = (m: string) => shown('fr', find(preflight(d, [], 'empty', undefined, null, findPlotter(m), ['empty']), 'holder-empty').text);
    expect(at('cameo4')).toContain('porte-lame de gauche et');
    expect(at('portrait4')).toContain('porte-lame et');
  });
});
