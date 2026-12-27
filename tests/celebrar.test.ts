import { beforeEach, describe, expect, it } from 'vitest';
import * as ops from '../src/model/ops';
import { emptyCollection } from '../src/model/types';
import { collection } from '../src/store';
import { celebrate, completed, noteAdded } from '../src/ui/Celebrar';

/** Una hoja con dos cartas: la primera la tengo y la segunda me falta. */
let missing = '';
beforeEach(() => {
  const col = emptyCollection();
  ops.createSheet(col, 'Favoritas');
  col.owned[ops.addCard(col, 's1', { n: 'Mew' })!] = true;
  missing = ops.addCard(col, 's1', { n: 'Gengar' })!;
  collection.value = col;
  completed.value = '';
});
const mark = () => (collection.value = { ...collection.value, owned: { ...collection.value.owned, [missing]: true } });

describe('confeti de hoja completa', () => {
  it('sale al marcar la última que faltaba', () => {
    mark();
    celebrate(missing);
    expect(completed.value).toBe('«Favoritas»');
  });

  it('no sale con una carta recién agregada; pasada una hora, sí', () => {
    const t = Date.now();
    noteAdded(missing, t);
    mark();
    celebrate(missing, t + 60_000);
    expect(completed.value).toBe('');
    celebrate(missing, t + 2 * 3600_000);
    expect(completed.value).toBe('«Favoritas»');
  });
});
