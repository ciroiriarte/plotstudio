import { hasPrint } from './tiles';
import type { DesignObject, Doc, MatKind, Matrix, Pt } from './types';
import { applyPt, boxOfContours, boxOfPts, flatten, insideRings, polyArea, polyLength, translate } from './geometry';
import { booleanRings, closedRings, ringsArea } from './boolean';
import { objectContours, onlyLines } from './shapes';
import { findMaterial, STONE_FILM, type Material } from './materials';
import { buildPlan, isPen, layerSettings, REG, shiftPlan, type Printer } from './plan';
import { canUse, DEFAULT_PLOTTER, fitSheet, holderOf, MATS, matLabel, reach, sheetLimit, sheetMost, SMALL_MAT, type Plotter } from './machines';
import type { Command } from './commands';
import { later, type Text, type Value } from './i18n/message';
import { onShape, placeOnMaterial, shrinkOntoMaterial, region, runLayers, within } from './region';

export interface Issue {
  id: string;
  /** error blocks the cut, warning needs a look, info is a hint */
  level: 'error' | 'warning' | 'info';
  text: Text;
  objects?: string[];
  /** One click repair */
  fix?: { label: Text; commands: Command[]; /** Needs a decision, so the window opens a dialog instead of repairing right away */ open?: 'split' };
}

/** Whether lines or closed shapes reach into one of the squares of side `a` */
function inZones(lines: Pt[][], closed: boolean, zones: number[][], a: number): boolean {
  return zones.some(([x, y]) => lines.some((l) => l.some(([px, py], i) => {
    const [qx, qy] = i ? l[i - 1] : [px, py], n = Math.max(1, Math.ceil(Math.hypot(px - qx, py - qy)));
    for (let k = 0; k <= n; k++) { const u = qx + ((px - qx) * k) / n, v = qy + ((py - qy) * k) / n; if (u > x && u < x + a && v > y && v < y + a) return true; }
    return false;
  })) || (closed && insideRings(x + a / 2, y + a / 2, lines)));
}
/** `offset`: position correction of the machine. `tool`: what the machine reports for holder 1, if a machine is connected, `tools`: for each holder */
export function preflight(doc: Doc, custom: Material[] = [], tool: string | null = null, offset: { x: number; y: number } = { x: 0, y: 0 }, printer?: Printer | null, machine: Plotter = DEFAULT_PLOTTER, tools: string[] = [], matUnit: 'in' | 'cm' = 'in'): Issue[] {
  const out: Issue[] = [], { job } = doc, mat = findMaterial(job.materialId, custom);
  const plan = buildPlan(doc, custom, printer);
  const active = new Map(doc.layers.filter((l) => l.visible && l.action !== 'print').map((l) => [l.id, l]));
  const objs = doc.objects.filter((o) => active.has(o.layerId) && o.type !== 'image' && o.contours.length);

  if (!plan.steps.length) {
    out.push({ id: 'empty', level: 'error', text: later('check.empty') });
    return out;
  }

  const outside = objs.filter((o) => {
    const b = boxOfContours(objectContours(o));
    return b && (b.x < -0.01 || b.y < -0.01 || b.x + b.w > job.media.w + 0.01 || b.y + b.h > job.media.h + 0.01);
  });
  const cm = (v: number) => Math.round(v) / 10;
  if (job.scrap && !job.regmarks || (job.colorMarks && !outside.length)) {
    const shape = !job.regmarks && job.scrap?.shape;
    if (plan.bounds && !within(plan.bounds, region(job)) && !(shape && onShape(plan.steps.flatMap((s) => s.paths), shape))) {
      const p = placeOnMaterial(doc), r = region(job), size = p && !p.commands ? { w: cm(p.need.w), h: cm(p.need.h), roomW: cm(r.w), roomH: cm(r.h) } : null;
      const text = job.scrap ? (!size ? later('place.scrap') : shape ? later('place.scrapShape') : job.colorMarks ? later('place.scrapRoomCrosses', size) : later('place.scrapRoom', size))
        : within(plan.bounds, { x: 0, y: 0, ...job.media }) ? (size ? later('place.matRoom', size) : later('place.mat')) : size ? later('place.materialRoom', size) : later('place.material');
      const less = p && !p.commands ? shrinkOntoMaterial(doc, p.need) : null;
      out.push({ id: 'place', level: 'error', text, fix: p?.commands ? { label: job.scrap ? later('fix.ontoScrap') : later('fix.move'), commands: p.commands } : less ? { label: later('fix.shrink'), commands: less } : undefined });
    }
  } else if (outside.length) {
    // Printed parts move along, otherwise the cut would no longer match them.
    const shown = new Set(doc.layers.filter((l) => l.visible || job.separate).map((l) => l.id)), ids = doc.objects.filter((o) => shown.has(o.layerId)).map((o) => o.id), all = boxOfPts(objs.flatMap((o) => objectContours(o).map((c) => flatten(c, 0.05))))!;
    const room = region(job), fits = all.w <= room.w && all.h <= room.h, drawn = !fits && plan.steps.every((s) => s.kind === 'pen'), less = drawn ? shrinkOntoMaterial(doc, { w: all.w, h: all.h }) : null;
    out.push({
      id: 'outside', level: 'error', objects: outside.map((o) => o.id),
      text: later('check.outside', { n: outside.length }),
      fix: fits ? { label: later('fix.ontoMaterial'), commands: [{ type: 'align', ids, edge: 'inside', to: 'media' }] } : less ? { label: later('fix.shrink'), commands: less } : !hasPrint(doc) ? { label: later('fix.split'), commands: [], open: 'split' } : undefined,
    });
  }
  const usual = machine.mats[0];
  /** A mat by its name: inches as they stand on it, or centimetres with the decimal sign of the language */
  const named = (k: MatKind): Value => { if (matUnit === 'in' || k === 'none') return matLabel(k); const { w, h, name } = MATS[k], size = { w: cm(w), h: cm(h) }; return name.endsWith('(A4)') ? later('mat.cmA4', size) : later('mat.cm', size); };
  if (!canUse(job.mat, machine)) {
    out.push({
      id: 'mat-model', level: 'error', text: later('check.matModel', { mat: named(job.mat), cutter: machine.name }),
      fix: { label: later('fix.mat', { mat: named(usual) }), commands: [{ type: 'job', patch: { mat: usual, media: fitSheet(job.media, usual, machine) } }] },
    });
  }
  const m = sheetLimit(job.mat, machine), most = sheetMost(job.mat, machine), far = reach(job.mat, machine), mm = (v: number) => Math.round(v * 10) / 10;
  if (job.media.w > most.w + 0.01 || job.media.h > most.h + 0.01) {
    out.push({
      id: 'media', level: 'error', text: later(job.mat === 'none' ? 'check.widerThanCutter' : 'check.largerThanMat', { w: mm(most.w), h: mm(most.h) }),
      fix: { label: later('fix.sheetSize'), commands: [{ type: 'job', patch: { media: fitSheet(job.media, job.mat, machine) } }] },
    });
  }
  // Printing leaves the marks where they are, so they have to be on the mat as well, or the sensor looks for them in the air.
  const extra = job.mat === 'none' ? { w: 0, h: 0 } : { w: job.media.w - m.w, h: job.media.h - m.h }, past = Math.max(extra.w, extra.h);
  if (plan.regmarks && !out.length && past > job.regInset) {
    const regInset = Math.ceil(past) + 1;
    out.push({
      id: 'reg-mat', level: 'error', text: later('check.marksOffMat'),
      fix: { label: later('fix.marksInwards'), commands: [{ type: 'job', patch: { regInset } }] },
    });
  }
  // The correction may push a cut at the very edge out of the reach of the machine, and some take wider sheets than they can cut.
  const at = plan.regmarks ? null : shiftPlan(plan, offset).bounds;
  if (at && !out.length && !within(at, { x: 0, y: 0, ...far }, 0.05)) {
    const need = (lo: number, len: number, max: number) => (lo < 0 ? -lo : lo + len > max ? max - lo - len : 0), dx = need(at.x, at.w, far.w), dy = need(at.y, at.h, far.h);
    const pen = plan.steps.every((x) => x.kind === 'pen');
    out.push({
      id: 'reach', level: 'error', text: offset.x || offset.y ? later('check.reachOffset') : at.y + at.h > far.h + 0.05 || (at.x + at.w > far.w + 0.05 && job.mat !== 'none' && far.w === MATS[job.mat].w) ? (pen ? later('check.penOffMat') : later('check.bladeOffMat')) : later('check.reachEdge', { cutter: machine.name, w: mm(far.w) }),
      fix: at.w <= far.w && at.h <= far.h ? { label: later('fix.move'), commands: [{ type: 'transform', ids: doc.objects.map((o) => o.id), matrix: translate(job.mirror ? -dx : dx, dy) }] } : undefined,
    });
  }
  if (!job.scrap && extra.w > 0.05 && !out.some((i) => i.id === 'media')) out.push({ id: 'overhang', level: 'warning', text: later('check.overhang', { w: mm(extra.w) }) });
  const blade = plan.steps.some((s) => s.kind === 'blade');
  if (blade && mat.mirrored && !job.mirror && !objs.every((o) => o.stones)) {
    out.push({ id: 'mirror', level: 'error', text: later('check.mirror'), fix: { label: later('fix.mirrorOn'), commands: [{ type: 'job', patch: { mirror: true } }] } });
  } else if (!mat.mirrored && job.mirror && mat.group !== 'custom') {
    out.push({ id: 'mirror-off', level: 'warning', text: later('check.mirrorOff'), fix: { label: later('fix.mirrorOff'), commands: [{ type: 'job', patch: { mirror: false } }] } });
  }
  if (blade && mat.needsMat && job.mat === 'none') out.push({ id: 'mat', level: 'warning', text: later('check.needsMat'), fix: { label: later('fix.mat', { mat: MATS[usual].name }), commands: [{ type: 'job', patch: { mat: usual } }] } });

  // Film for pressing is blank. The cutter would search in vain for marks that are printed on other sheets.
  if (blade && plan.regmarks && mat.group === 'htv' && mat.id !== 'sublimation') out.push({ id: 'marks-film', level: 'warning', text: later('check.marksOnFilm'), fix: { label: later('fix.marksOff'), commands: [{ type: 'job', patch: { regmarks: false } }] } });

  if (plan.regmarks) {
    if (Math.min(job.media.w, job.media.h) > 297 || Math.max(job.media.w, job.media.h) > 420) out.push({ id: 'reg-paper', level: 'warning', text: later('check.sheetOverA3'), fix: { label: later('fix.a4'), commands: [{ type: 'job', patch: { media: { w: 210, h: 297 } } }] } });
    const i = job.regInset, a = REG.arm + 1, W = job.media.w, H = job.media.h;
    if (plan.regmarks.w < 60 || plan.regmarks.h < 60) out.push({ id: 'reg-size', level: 'error', text: later('check.sheetTooSmall') });
    const zones = [[i, i], [W - i - a, i], [i, H - i - a]];
    const lines = (o: DesignObject) => objectContours(o).map((q) => flatten(q, 0.05)), shapes = objs.map((o) => ({ o, l: lines(o), closed: objectContours(o).every((q) => q.closed) }));
    // Only the shape itself counts: a large box may leave the corners free although its rectangle does not.
    const onMark = (l: Pt[][], closed: boolean) => {
      const c = boxOfPts(l), b = c && (job.mirror ? { ...c, x: W - c.x - c.w } : c), near = b ? zones.filter(([x, y]) => b.x < x + a && b.x + b.w > x && b.y < y + a && b.y + b.h > y) : [];
      return near.length > 0 && inZones(job.mirror ? l.map((q) => q.map(([x, y]): Pt => [W - x, y])) : l, closed, near, a);
    };
    const past = (l: Pt[][]) => { const b = boxOfPts(l); return !!b && (b.x < i || b.y < i || b.x + b.w > W - i || b.y + b.h > H - i); };
    const over = shapes.filter((x) => past(x.l)), hit = over.length ? [] : shapes.filter((x) => onMark(x.l, x.closed));
    if (over.length || hit.length) {
      // As large as it can stay and as close to where it is as possible. Printed parts come along.
      const all = boxOfPts(shapes.flatMap((x) => x.l))!, free = { w: W - 2 * i - 1, h: H - 2 * i - 1 }, most = Math.min(1, free.w / all.w, free.h / all.h), seen = new Set(doc.layers.filter((l) => l.visible).map((l) => l.id));
      let fix: Issue['fix'];
      for (let k = most; !fix && k > most * 0.7; k -= 0.02) {
        const w = all.w * k, h = all.h * k, stay = (at: number, len: number, room: number) => Math.min(i + 0.5 + room - len, Math.max(i + 0.5, at));
        for (const [x, y] of [[stay(all.x + (all.w - w) / 2, w, free.w), stay(all.y + (all.h - h) / 2, h, free.h)], [(W - w) / 2, (H - h) / 2]]) {
          const m: Matrix = [k, 0, 0, k, x - all.x * k, y - all.y * k];
          if (shapes.some((q) => onMark(q.l.map((r) => r.map(([u, v]) => applyPt(m, u, v))), q.closed))) continue;
          fix = { label: k < 1 ? later('fix.shrink') : later('fix.move'), commands: [{ type: 'transform', ids: doc.objects.filter((o) => seen.has(o.layerId)).map((o) => o.id), matrix: m }] };
          break;
        }
      }
      out.push({ id: 'reg-zone', level: 'error', objects: (over.length ? over : hit).map((x) => x.o.id), fix, text: over.length ? later('check.outsideMarks')
        : later('check.onMarks') });
    }
  }

  // Unwelded overlaps would cut right through the neighbour.
  const drawn = new Set([...active.values()].filter((l) => isPen(doc, l, custom)).map((l) => l.id)), cut = objs.filter((o) => active.get(o.layerId)!.action === 'cut' && !drawn.has(o.layerId));
  const set = cut.filter((o) => o.stones), plain = cut.filter((o) => !o.stones);
  const geo = plain.slice(0, 150).map((o) => { const cs = objectContours(o); return { o, cs, b: boxOfContours(cs)!, closed: cs.some((c) => c.closed) }; }).filter((g) => g.closed);
  const over = new Set<string>(), dup = new Set<string>();
  for (let i = 0; i < geo.length; i++) for (let j = i + 1; j < geo.length; j++) {
    const p = geo[i], q = geo[j];
    if (p.o.layerId !== q.o.layerId || p.b.x > q.b.x + q.b.w || q.b.x > p.b.x + p.b.w || p.b.y > q.b.y + q.b.h || q.b.y > p.b.y + p.b.h) continue;
    const inter = ringsArea(booleanRings('intersect', p.cs, [q.cs]));
    if (inter < 0.05) continue;
    const ap = ringsArea(booleanRings('union', p.cs, [])), aq = ringsArea(booleanRings('union', q.cs, []));
    if (inter > 0.995 * Math.max(ap, aq)) dup.add(q.o.id);
    // Fully contained shapes are holes or inner details and cut cleanly.
    else if (inter < 0.995 * Math.min(ap, aq)) { over.add(p.o.id); over.add(q.o.id); }
  }
  if (dup.size) out.push({ id: 'duplicate', level: 'warning', objects: [...dup], text: later('check.duplicate', { n: dup.size }), fix: { label: later('fix.duplicates'), commands: [{ type: 'delete', ids: [...dup] }] } });
  if (over.size) out.push({ id: 'overlap', level: 'warning', objects: [...over], text: later('check.overlap'), fix: { label: later('fix.weld'), // One weld per layer, so that nothing changes colour.
    commands: [...active.keys()].map((id) => cut.filter((o) => o.layerId === id && over.has(o.id)).map((o) => o.id)).filter((ids) => ids.length).map((ids): Command => ({ type: 'boolean', op: 'union', ids })) } });

  // A template is nothing but holes. It is made on its own, whatever else belongs to the design.
  const film = { label: later('fix.template'), commands: [{ type: 'template' } as Command] };
  if (objs.some((o) => o.stones && drawn.has(o.layerId))) out.push({ id: 'stones-pen', level: 'warning', text: later('check.stonesPen'), fix: film });
  else if (set.length && job.materialId !== STONE_FILM && (mat.mirrored || mat.group === 'vinyl')) out.push({ id: 'stones-film', level: 'info', text: later('check.stonesFilm'), fix: film });
  else if (set.length && plain.length && job.materialId === STONE_FILM) out.push({ id: 'stones-only', level: 'warning', text: later('check.stonesOnly'), fix: { ...film, label: later('fix.onlyHoles') } });

  const tiny = geo.filter((g) => closedRings(g.cs, 0.05).some((r, _, all) => {
    const b = boxOfPts([r])!;
    return Math.max(b.w, b.h) < 1.2 && !(all.length > 1 && all.some((q) => q !== r && Math.abs(polyArea(q)) < Math.abs(polyArea(r)) && insideRings(q[0][0], q[0][1], [r])));
  }));
  if (tiny.length) out.push({ id: 'tiny', level: 'warning', objects: tiny.map((g) => g.o.id), text: later('check.tiny') });

  const written = objs.filter((o) => o.type === 'text' && !o.stones && onlyLines(o) && !drawn.has(o.layerId));
  if (written.length) out.push({ id: 'pen-text', level: 'warning', objects: written.map((o) => o.id), text: later('check.penText'), fix: { label: later('fix.pen'), commands: [{ type: 'draw', ids: written.map((o) => o.id) }] } });
  // The lines of a puzzle run from edge to edge, so this hint would only confuse.
  const open = plain.filter((o) => !(o.layerId === 'inner' && doc.layers.some((l) => l.id === 'rim')) && !written.includes(o) && o.contours.some((c) => !c.closed && polyLength(flatten(c)) > 2));
  if (open.length) out.push({ id: 'open', level: 'info', objects: open.map((o) => o.id), text: later('check.openLines') });

  for (const l of active.values()) {
    const s = layerSettings(doc, l, custom);
    if (s.force > 33 || s.force < 1 || s.speed < 1 || s.speed > machine.maxSpeed || (s.depth !== null && (s.depth < 0 || s.depth > 10))) out.push({ id: `range-${l.id}`, level: 'error', text: later('check.range', { layer: l.name, speed: machine.maxSpeed }) });
  }
  const pen = plan.steps.find((s) => s.kind === 'pen'), knife = plan.steps.find((s) => s.kind === 'blade'), sits = (n: 1 | 2) => (n === 1 ? tool : tools[1] ?? null);
  // In holders of their own, pen and blade can both be in place from the start.
  const penAt = pen && holderOf(pen.settings, machine), swap = !!pen && !!knife && holderOf(knife.settings, machine) === penAt;
  if (knife && !swap && sits(holderOf(knife.settings, machine)) === 'pen') {
    out.push({ id: 'holder-pen', level: 'warning', text: later('check.penInHolder') });
  }
  if (knife && !swap && sits(holderOf(knife.settings, machine)) === 'empty') {
    out.push({ id: 'holder-empty', level: 'warning', text: later(machine.holders === 1 ? 'check.noBlade' : holderOf(knife.settings, machine) === 2 ? 'check.noBladeRight' : 'check.noBladeLeft') });
  }
  if (blade && tool === 'ratchet') out.push({ id: 'ratchet', level: 'info', text: later('check.ratchet') });
  const colours = runLayers(doc).filter((l) => l.action === 'cut');
  if (!job.separate && !job.regmarks && new Set(colours.map((l) => l.color.toLowerCase())).size > 1) out.push({ id: 'colors', level: 'info', text: later('check.colours', { n: colours.length }), fix: { label: later('fix.layers'), commands: [{ type: 'job', patch: { separate: true, colorMarks: true } }] } });
  if (penAt && sits(penAt) !== 'pen') {
    out.push({ id: 'pen', level: swap || (sits(penAt) && sits(penAt) !== 'empty') ? 'warning' : 'info', text: later(machine.holders === 1 ? 'check.insertPen' : penAt === 1 ? 'check.insertPenLeft' : 'check.insertPenRight') });
  }
  if (swap) out.push({ id: 'toolchange', level: 'info', text: later('check.toolChange') });
  const pens = runLayers(doc).filter((l) => l.action === 'pen');
  if (!job.separate && new Set(pens.map((l) => l.color.toLowerCase())).size > 1) out.push({ id: 'pens', level: 'info', text: later('check.pens', { n: pens.length }), fix: { label: later('fix.layers'), commands: [{ type: 'job', patch: { separate: true } }] } });
  if (job.mat === SMALL_MAT && machine.width > 300) out.push({ id: 'small-mat', level: 'info', text: later('check.smallMat') });
  if (job.mat === 'none' && job.media.w < machine.width - 60) out.push({ id: 'narrow', level: 'info', text: later('check.narrow') });
  return out.sort((a, b) => 'ewi'.indexOf(a.level[0]) - 'ewi'.indexOf(b.level[0]));
}
