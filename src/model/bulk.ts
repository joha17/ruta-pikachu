// Varias cartas a la vez: moverlas a otra hoja o quitarlas de su hoja o de la Caja.
// Todo o nada: si no caben, no se toca ninguna. Los bolsillos se nombran por su `slotKey`
// (la carta base), así que un bolsillo con variantes va completo.

import { aliases, canon, isExtra, MAX_CARDS, slots } from './catalog';
import { moveCond } from './condition';
import { keyOf, localOfKey, newId } from './keys';
import { editableOf, moveBoxToSheet, moveTrack, ownedToBox, placeBox, removeBox, removeCard, usedKeys, type PhotoChanges, type RemoveResult } from './ops';
import type { CardDef, Collection, PriceBook, SheetDef } from './types';

export type MoveResult = { err: string } | { moved: number; photos: PhotoChanges };

const FIELDS = ['n', 'num', 'set', 'rar', 'tcg', 'url', 'lang', 'graded'] as const;

/** Une los cambios de fotos de varias operaciones. */
function join(list: PhotoChanges[]): PhotoChanges {
  const move = list.flatMap((p) => p.move ?? []);
  const from = new Set(move.map(([k]) => k));
  const remove = list.flatMap((p) => p.remove ?? []).filter((k) => !from.has(k));
  return { ...(move.length ? { move } : {}), ...(remove.length ? { remove } : {}) };
}

/** Cuántas cartas más caben en una hoja (en las fijas el tope cuenta solo las agregadas). */
export function roomIn(col: Collection, sh: SheetDef): number {
  const n = sh.fixed ? ((col.extra ?? []).find((e) => e.id === sh.id)?.cards.length ?? 0) : sh.cards.length;
  return Math.max(0, MAX_CARDS - n);
}

/**
 * Mueve cartas a otra hoja. `keys` son bolsillos de una misma hoja, o cartas de la Caja.
 * De la Caja quedan marcadas como mías, y si la hoja ya tenía el bolsillo de esa misma carta
 * vacío, va ahí en vez de repetirse. De otra hoja conservan todo: si la tengo o me falta, precio, fotos,
 * alertas, condición y variantes.
 */
export function moveCards(
  col: Collection,
  prices: PriceBook,
  sheets: SheetDef[],
  keys: string[],
  destId: string,
  hasPhoto: (k: string) => boolean,
): MoveResult {
  const dest = sheets.find((s) => s.id === destId);
  if (!dest) return { err: 'No encontré esa hoja.' };
  const alias = aliases(sheets);

  const boxIds = keys.filter((k) => k.startsWith('b:')).map(localOfKey);
  const box = col.box.filter((b) => boxIds.includes(b.id));
  // Bolsillos vacíos de la hoja que esperan justo esa carta (por su id de TCGdex).
  const free = slots(dest, col).filter((s) => s.card.tcg && !col.owned[canon(alias, s.key)]);
  const place = new Map<string, string>();
  for (const b of box) {
    const i = free.findIndex((s) => s.card.tcg === b.tcg && (s.card.lang ?? 'en') === (b.lang ?? 'en'));
    if (i >= 0) place.set(b.id, free.splice(i, 1)[0]!.key);
  }

  const src = sheets.find((s) => s.id !== destId && s.cards.some((c) => keys.includes(keyOf(s.id, c.k))));
  const sl = src ? slots(src, col).filter((s) => keys.includes(s.slotKey)) : [];

  const total = box.length + sl.length;
  if (!total) return { err: 'Elige al menos una carta.' };
  const need = total - place.size;
  const room = roomIn(col, dest);
  if (need > room) return { err: room ? `No caben: en «${dest.name}» solo ${room === 1 ? 'queda 1 lugar' : `quedan ${room} lugares`}.` : `«${dest.name}» está llena.` };

  const photos: PhotoChanges[] = [];
  for (const b of box) {
    const to = place.get(b.id);
    if (to) photos.push(placeBox(col, alias, b.id, to, hasPhoto));
    else {
      const r = moveBoxToSheet(col, prices, b.id, dest.fixed ? dest.id : dest.id.slice(2));
      if (r) photos.push(r.photos);
    }
  }
  if (src && sl.length) photos.push(moveSlots(col, prices, sheets, alias, src, sl, destId, hasPhoto));
  return { moved: total, photos: join(photos) };
}

function moveSlots(
  col: Collection,
  prices: PriceBook,
  sheets: SheetDef[],
  alias: Record<string, string>,
  src: SheetDef,
  sl: ReturnType<typeof slots>,
  destId: string,
  hasPhoto: (k: string) => boolean,
): PhotoChanges {
  const e = editableOf(col, destId, true)!;
  const all = sl.flatMap((s) => [s.base, ...(s.base.alts ?? [])].map((c) => keyOf(src.id, c.k)));
  const elsewhere = usedKeys(sheets, alias, new Set(all));
  const move: Array<[string, string]> = [];

  const copy = (c: CardDef): CardDef => {
    const raw = keyOf(src.id, c.k);
    const k = canon(alias, raw);
    e.cs.seq = (e.cs.seq || 0) + 1;
    const nc = { k: newId(e.pfx, e.cs.seq) } as CardDef;
    for (const f of FIELDS) if (c[f]) nc[f] = c[f];
    nc.n = `${c.prefix ?? ''}${c.n}`;
    const to = keyOf(e.sid, nc.k);
    if (elsewhere.has(k)) {
      // La misma carta física también está en otra hoja: sigue siendo una sola.
      nc.same = k;
      if (raw !== k && hasPhoto(raw)) move.push([raw, to]);
      return nc;
    }
    for (const m of [col.owned, col.wish] as const)
      if (m[k]) {
        m[to] = true;
        delete m[k];
      }
    if (col.manual[k]) {
      col.manual[to] = col.manual[k];
      delete col.manual[k];
    }
    moveCond(col, k, to);
    moveTrack(col, k, to);
    if (prices.usd[k] != null) {
      prices.usd[to] = prices.usd[k];
      delete prices.usd[k];
    }
    for (const day of Object.values(prices.hist))
      if (k in day) {
        day[to] = day[k]!;
        delete day[k];
      }
    const from = [raw, k].find((x) => hasPhoto(x));
    if (from) move.push([from, to]);
    return nc;
  };

  for (const s of sl) {
    const nc = copy(s.base);
    if (s.base.alts?.length) nc.alts = s.base.alts.map(copy);
    if (s.isAlt) {
      const i = s.base.alts!.indexOf(s.card);
      col.variant[keyOf(e.sid, nc.k)] = keyOf(e.sid, nc.alts![i]!.k);
    }
    e.cs.cards.push(nc);

    delete col.variant[s.slotKey];
    if (src.fixed && !isExtra(col, src.id, s.base.k)) {
      col.hiddenCards[s.slotKey] = true;
      continue;
    }
    const from = editableOf(col, src.id)?.cs;
    if (from) from.cards = from.cards.filter((c) => c.k !== s.base.k);
    if (col.order[src.id]) {
      col.order[src.id] = col.order[src.id]!.filter((k) => k !== s.base.k);
      if (!col.order[src.id]!.length) delete col.order[src.id];
    }
  }
  return move.length ? { move } : {};
}

/** Cuántas de estas cartas de una hoja pasarían a la Caja al quitarlas (las que tengo y no están en otra hoja). */
export function goToBox(col: Collection, sheets: SheetDef[], keys: string[]): number {
  const alias = aliases(sheets);
  const list = slotCards(sheets, keys);
  const elsewhere = usedKeys(sheets, alias, new Set(list.map((x) => x.key)));
  return new Set(list.map((x) => canon(alias, x.key)).filter((k) => col.owned[k] && !elsewhere.has(k))).size;
}

function slotCards(sheets: SheetDef[], keys: string[]): Array<{ key: string; card: CardDef }> {
  const want = new Set(keys);
  return sheets.flatMap((s) =>
    s.cards.filter((c) => want.has(keyOf(s.id, c.k))).flatMap((c) => [c, ...(c.alts ?? [])].map((o) => ({ key: keyOf(s.id, o.k), card: o }))),
  );
}

/** Quita bolsillos de una hoja (lo que tengo pasa a la Caja) o cartas de la Caja (se borran). */
export function removeCards(
  col: Collection,
  prices: PriceBook,
  sheets: SheetDef[],
  keys: string[],
  hasPhoto: (k: string) => boolean,
): RemoveResult {
  const photos: PhotoChanges[] = keys.filter((k) => k.startsWith('b:')).map((k) => removeBox(col, localOfKey(k)));
  const list = slotCards(sheets, keys);
  // Primero todas juntas a la Caja: si no caben, no se quita ninguna.
  const r = ownedToBox(col, prices, sheets, list, hasPhoto);
  if ('err' in r) return r;
  photos.push(r.photos);
  for (const k of keys) {
    if (k.startsWith('b:')) continue;
    const x = removeCard(col, prices, sheets, k, hasPhoto);
    if (!('err' in x)) photos.push(x.photos);
  }
  return { moved: r.moved.length, photos: join(photos) };
}
