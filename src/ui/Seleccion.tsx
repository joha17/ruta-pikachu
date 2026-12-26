// «Seleccionar varias»: qué cartas están elegidas y la barra de abajo para moverlas o quitarlas.

import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { actUndoable, hasPhoto, say, sayUndo } from '../actions';
import { goToBox, moveCards, removeCards, roomIn } from '../model/bulk';
import type { PhotoChanges } from '../model/ops';
import type { Collection, PriceBook, SheetDef } from '../model/types';
import { collection, sheets } from '../store';

/** Dónde se está seleccionando: el id de la hoja, 'box' (la Caja) o '' (en ningún lado). */
export const selecting = signal('');
/** Bolsillos (`slotKey`) o cartas de la Caja elegidos. */
export const selected = signal<Set<string>>(new Set());

export function startSelect(where: string): void {
  selected.value = new Set();
  selecting.value = where;
}
export function stopSelect(): void {
  selecting.value = '';
  selected.value = new Set();
}
export function toggleSel(key: string): void {
  const s = new Set(selected.value);
  if (!s.delete(key)) s.add(key);
  selected.value = s;
}

const cards = (n: number) => (n === 1 ? '1 carta' : `${n} cartas`);

/** Barra fija de abajo. `keys` son las cartas a la vista; `sheet`, la hoja (sin ella, es la Caja). */
export function SelBar({ keys, sheet }: { keys: string[]; sheet?: SheetDef }) {
  const [step, setStep] = useState<'' | 'move' | 'del'>('');
  const [dest, setDest] = useState('');
  const col = collection.value;
  // Solo cuentan las que siguen a la vista (otra copia de la app pudo haber quitado alguna).
  const sel = keys.filter((k) => selected.value.has(k));
  const n = sel.length;
  const all = n === keys.length;
  const targets = sheets.value.filter((s) => s.id !== sheet?.id && roomIn(col, s) > 0);
  const to = targets.find((s) => s.id === dest) ?? targets[0];

  useEffect(() => {
    if (!n) setStep('');
  }, [n]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) stopSelect();
    };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, []);

  function run(op: (c: Collection, p: PriceBook) => { err: string } | { moved: number; photos: PhotoChanges }, text: (moved: number) => string) {
    let err = '';
    let moved = 0;
    const undo = actUndoable((c, p) => {
      const r = op(c, p);
      if ('err' in r) {
        err = r.err;
        return;
      }
      moved = r.moved;
      return r.photos;
    });
    if (err) return say(err, false);
    stopSelect();
    sayUndo(text(moved), () => void undo());
  }

  const move = () =>
    to &&
    run(
      (c, p) => moveCards(c, p, sheets.value, sel, to.id, hasPhoto),
      () => `${cards(n)} ${n === 1 ? 'pasó' : 'pasaron'} a «${to.name}».`,
    );
  const del = () =>
    run(
      (c, p) => removeCards(c, p, sheets.value, sel, hasPhoto),
      (m) => (sheet ? `${cards(n)} fuera de la hoja${m ? ` (${m} a la caja)` : ''}.` : `Liberaste ${cards(n)} de la caja. ¡Adiós!`),
    );

  const toBox = step === 'del' && sheet ? goToBox(col, sheets.value, sel) : 0;
  // En una hoja propia, lo que me falta se borra; en una fija queda oculto y se puede volver a mostrar.
  const rest = !sheet || toBox === n ? '' : sheet.fixed ? ' Puedes volver a mostrarlas desde «Editar o quitar hoja».' : toBox ? ' Las demás se borran.' : '';
  return (
    <>
      <div class="selbar-space" aria-hidden="true" />
      <div class="selbar" role="region" aria-label="Cartas seleccionadas">
        <div class="selbar-top">
          <strong role="status">{n ? `${n} ${n === 1 ? 'seleccionada' : 'seleccionadas'}` : 'Toca las cartas'}</strong>
          <button class="linkish" onClick={() => (selected.value = new Set(all ? [] : keys))}>
            {all ? 'Ninguna' : 'Todas'}
          </button>
          <button class="btn sm quiet" onClick={stopSelect}>
            Cancelar
          </button>
        </div>
        {step === 'move' && to ? (
          <div class="selbar-row">
            <select aria-label="Hoja a la que moverlas" value={to.id} onChange={(e) => setDest(e.currentTarget.value)}>
              {targets.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} · {cards(s.cards.length)}
                </option>
              ))}
            </select>
            <button class="btn primary" onClick={move}>
              Mover {n}
            </button>
            <button class="btn quiet" onClick={() => setStep('')}>
              Atrás
            </button>
          </div>
        ) : step === 'del' ? (
          <>
            <p class="selbar-msg">
              {sheet
                ? toBox
                  ? `¿Quitar ${cards(n)} de «${sheet.name}»? ${toBox === n ? (n === 1 ? 'La tienes: pasa' : 'Las tienes: pasan') : toBox === 1 ? '1 que tienes pasa' : `${toBox} que tienes pasan`} a la caja.${rest}`
                  : `¿Quitar ${cards(n)} de «${sheet.name}»?${rest}`
                : `¿Liberar ${cards(n)}? ${n === 1 ? 'Sale' : 'Salen'} de la caja con sus fotos y ${n === 1 ? 'deja' : 'dejan'} de contar en tu colección.`}
            </p>
            <div class="selbar-row">
              <button class="btn danger" onClick={del}>
                Sí, {sheet ? 'quitar' : 'liberar'} {n}
              </button>
              <button class="btn quiet" onClick={() => setStep('')}>
                No
              </button>
            </div>
          </>
        ) : (
          <div class="selbar-row">
            <button class="btn primary" disabled={!n || !targets.length} onClick={() => setStep('move')}>
              Mover a otra hoja…
            </button>
            <button class="btn danger" disabled={!n} onClick={() => setStep('del')}>
              {sheet ? 'Quitar de la hoja' : 'Liberar'}
            </button>
          </div>
        )}
        {!targets.length && <p class="selbar-msg">Para moverlas, crea otra hoja con «＋ Hoja».</p>}
      </div>
    </>
  );
}
