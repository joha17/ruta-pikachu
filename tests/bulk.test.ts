import { describe, expect, it } from 'vitest';
import { FIXED_SHEETS } from '../src/data';
import { moveCards, removeCards } from '../src/model/bulk';
import { aliases, allSheets, haveAndMissing, sheetsCompletedBy, MAX_BOX, MAX_CARDS, slots } from '../src/model/catalog';
import * as ops from '../src/model/ops';
import { explode, implode, merge, baseline, seqsOf } from '../src/sync/merge';
import { emptyCollection, emptyPrices } from '../src/model/types';

const no = () => false;
const S = (c = emptyCollection()) => allSheets(FIXED_SHEETS, c);

function two() {
  const col = emptyCollection();
  ops.createSheet(col, 'A');
  ops.createSheet(col, 'B');
  const a = ops.addCard(col, 's1', { n: 'Gengar', tcg: 'x-1' })!;
  const b = ops.addCard(col, 's1', { n: 'Mew', tcg: 'x-2' })!;
  const c = ops.addCard(col, 's1', { n: 'Eevee' })!;
  return { col, pr: emptyPrices(), a, b, c };
}

describe('mover varias cartas', () => {
  it('entre hojas propias conservan todo y no cambian los totales', () => {
    const { col, pr, a, b, c } = two();
    col.owned[a] = true;
    col.wish[b] = true;
    col.manual[b] = { v: 5, d: '2026-01-01' };
    col.cond = { [a]: 'LP' };
    col.stamp = { [a]: 'set-logo' };
    col.spend.x = { d: '2026-01-01', n: 'Gengar', v: 3, k: a };
    ops.setAlert(col, {}, b, 4);
    pr.usd[a] = 10;
    pr.hist['2026-01-01'] = { [a]: 9 };
    const r = moveCards(col, pr, S(col), [a, b], 'u:s2', (k) => k === a);
    expect(r).toEqual({ moved: 2, photos: { move: [[a, 'u:s2.c1']] } });
    expect(col.custom.map((s) => s.cards.map((x) => x.n))).toEqual([['Eevee'], ['Gengar', 'Mew']]);
    expect(col.owned).toEqual({ 'u:s2.c1': true });
    expect(col.wish).toEqual({ 'u:s2.c2': true });
    expect(col.manual['u:s2.c2']!.v).toBe(5);
    expect(Object.keys(col.alerts)).toEqual(['u:s2.c2']);
    expect(col.cond).toEqual({ 'u:s2.c1': 'LP' });
    expect(col.stamp).toEqual({ 'u:s2.c1': 'set-logo' });
    expect(col.spend.x.k).toBe('u:s2.c1');
    expect(pr.usd).toEqual({ 'u:s2.c1': 10 });
    expect(pr.hist['2026-01-01']).toEqual({ 'u:s2.c1': 9 });
    expect(slots(S(col).find((s) => s.id === 'u:s1')!, col)[0]!.key).toBe(c);
  });

  it('un bolsillo con variantes va completo y sigue mostrando la elegida', () => {
    const { col, pr, a } = two();
    const v = ops.addCard(col, 's1', { n: 'Gengar JP' }, 'c1')!;
    col.variant[a] = v;
    col.owned[v] = true;
    moveCards(col, pr, S(col), [a], 'u:s2', no);
    const s = slots(S(col).find((x) => x.id === 'u:s2')!, col)[0]!;
    expect(s.card.n).toBe('Gengar JP');
    expect(col.owned).toEqual({ [s.key]: true });
    expect(Object.keys(col.variant)).toEqual(['u:s2.c1']);
  });

  it('de una hoja fija a otra: se oculta allá, y una carta espejo sigue siendo una sola', () => {
    const col = emptyCollection();
    const pr = emptyPrices();
    ops.createSheet(col, 'A');
    // Una hoja fija con una carta que también está en otra.
    const al = aliases(S(col));
    const mirror = Object.keys(al).find((k) => S(col).some((s) => s.cards.some((c) => `${s.id}:${c.k}` === al[k])))!;
    const root = al[mirror]!;
    col.owned[root] = true;
    const before = haveAndMissing(S(col), col);
    moveCards(col, pr, S(col), [root], 'u:s1', no);
    expect(col.hiddenCards[root]).toBe(true);
    const after = haveAndMissing(S(col), col);
    expect(after.have).toEqual(before.have);
    expect(after.missing.length).toBe(before.missing.length);
    // Una sin espejo cambia de clave.
    col.owned['p:5'] = true;
    moveCards(col, pr, S(col), ['p:5'], 'u:s1', no);
    expect(col.owned['p:5']).toBeUndefined();
    expect(haveAndMissing(S(col), col).have.length).toBe(2);
  });

  it('de la caja: al bolsillo vacío que la espera, y las demás al final', () => {
    const { col, pr, a } = two();
    const x = ops.addBox(col, { n: 'Gengar', tcg: 'x-1' })!;
    const y = ops.addBox(col, { n: 'Gengar', tcg: 'x-1' })!;
    const z = ops.addBox(col, { n: 'Otra' })!;
    const r = moveCards(col, pr, S(col), [x, y, z].map((b) => `b:${b.id}`), 'u:s1', no);
    expect(r).toMatchObject({ moved: 3 });
    expect(col.box).toEqual([]);
    expect(col.owned[a]).toBe(true);
    expect(col.custom[0]!.cards.map((c) => c.n)).toEqual(['Gengar', 'Mew', 'Eevee', 'Gengar', 'Otra']);
    expect(Object.keys(col.owned).length).toBe(3);
  });

  it('si no caben todas, no mueve ninguna', () => {
    const { col, pr, a, b } = two();
    for (let i = 0; i < MAX_CARDS - 1; i++) ops.addCard(col, 's2', { n: `x${i}` });
    const snap = structuredClone(col);
    expect(moveCards(col, pr, S(col), [a, b], 'u:s2', no)).toHaveProperty('err');
    expect(col).toEqual(snap);
  });

  it('lo movido viaja igual por la sincronización', () => {
    const { col, pr, a, b } = two();
    const doc = baseline(explode(col, {}), seqsOf(col));
    moveCards(col, pr, S(col), [a, b], 'p', no);
    const back = implode(merge(doc, { ...doc, atoms: baseline(explode(col, {}), seqsOf(col)).atoms }), '2026-01-01');
    expect(back.extra![0]!.cards.map((c) => c.n)).toEqual(['Gengar', 'Mew']);
  });
});

describe('quitar varias cartas', () => {
  it('de una hoja: las que tengo pasan a la caja y el resto se borra', () => {
    const { col, pr, a, b } = two();
    col.owned[a] = true;
    col.spend.x = { d: '2026-01-01', n: 'Gengar', v: 3, k: a };
    const r = removeCards(col, pr, S(col), [a, b], () => true);
    expect(r).toEqual({ moved: 1, photos: { move: [[a, 'b:b1']], remove: [b] } });
    expect(col.box.map((x) => x.n)).toEqual(['Gengar']);
    expect(col.spend.x.k).toBe('b:b1');
    expect(col.custom[0]!.cards.map((x) => x.n)).toEqual(['Eevee']);
  });

  it('de la caja se eliminan', () => {
    const { col, pr } = two();
    for (const n of ['1', '2', '3']) ops.addBox(col, { n });
    expect(removeCards(col, pr, S(col), ['b:b1', 'b:b3'], no)).toEqual({ moved: 0, photos: { remove: ['b:b1', 'b:b3'] } });
    expect(col.box.map((x) => x.n)).toEqual(['2']);
  });

  it('si no caben en la caja, no quita ninguna', () => {
    const { col, pr, a, b } = two();
    col.owned[a] = col.owned[b] = true;
    for (let i = 0; i < MAX_BOX - 1; i++) ops.addBox(col, { n: `x${i}` });
    const snap = structuredClone(col);
    expect(removeCards(col, pr, S(col), [a, b], no)).toHaveProperty('err');
    expect(col).toEqual(snap);
  });
});

describe('hoja completa', () => {
  it('avisa solo de la hoja de esa carta y solo cuando no falta ninguna', () => {
    const { col, a, b, c } = two();
    const d = ops.addCard(col, 's2', { n: 'Otra' })!;
    col.owned[a] = col.owned[b] = col.owned[d] = true;
    expect(sheetsCompletedBy(S(col), col, b)).toEqual([]);
    col.owned[c] = true;
    expect(sheetsCompletedBy(S(col), col, c).map((s) => s.name)).toEqual(['A']);
  });
});
