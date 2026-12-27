// La colección: una hoja a la vez (o la Caja, o «Crear hoja»), elegida en la tira de arriba.

import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { act, ops, say } from '../actions';
import { FIXED_SHEETS, LISTS } from '../data';
import { boxDupes, dealText, type Deal } from '../model/box';
import { haveAndMissing, isOwned, MAX_BOX, MAX_CARDS, MAX_SHEETS, POCKETS, sheetCount, slots, type Slot } from '../model/catalog';
import { fmtDate, money, sumKeys } from '../model/money';
import { gainOf, gainText } from '../model/gain';
import { today } from '../model/keys';
import { priceRun } from '../prices';
import type { SheetDef } from '../model/types';
import { alias, binderOpen, collection, formView, isEmpty, openKey, prices, settings, sheets, updateSettings } from '../store';
import { Pocket } from '../ui/Pocket';
import { PriceStatus } from '../ui/PriceStatus';
import { go } from '../ui/router';
import { syncLast, syncMsg, syncNowFromTap, syncOn, syncStatus } from '../sync/engine';
import { accountsReady } from '../sync/firebase';
import { currentSheet, showSheet } from '../ui/sheetView';
import { sharing } from '../ui/Share';
import { ValueChart } from '../ui/ValueChart';
import { asistOpen } from '../ui/Asistente';
import { SelBar, selected, selecting, startSelect, stopSelect, toggleSel } from '../ui/Seleccion';

/** Hoja en modo «ordenar» y bolsillo elegido. */
const arranging = signal('');
const picked = signal('');
/** Hojas en «Ver completa». */
const previewing = signal<Set<string>>(new Set());
/** Explicación de los precios (ⓘ) abierta. */
const infoOpen = signal(false);
const valueOpen = signal(false);

/** $229.52 → «$230» para el resumen de arriba. */
const money0 = (v: number) => `$${Math.round(v).toLocaleString('en-US')}`;

/** Descripción en una línea; «más» la abre completa (con las filas de la hoja). */
function Desc({ children, extra }: { children: ComponentChildren; extra?: ComponentChildren }) {
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  const ref = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && !open) setLong(el.scrollWidth > el.clientWidth + 1);
  });
  return (
    <div class={`sh-desc${open ? ' open' : ''}`}>
      <p ref={ref}>{children}</p>
      {open && extra}
      {(long || extra || open) && (
        <button class="linkish" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'menos' : 'más'}
        </button>
      )}
    </div>
  );
}

function secId(sheetId: string) {
  return `s-${sheetId.replace(':', '-')}`;
}

/** Hojas fijas que quitaste, para volver a mostrarlas. */
function HiddenSheets() {
  const col = collection.value;
  const list = FIXED_SHEETS.filter((s) => col.hidden?.[s.id]);
  if (!list.length) return null;
  return (
    <div class="hidden-sheets">
      <h3>Hojas quitadas</h3>
      <p class="hint">Si la vuelves a mostrar, las cartas que pasaron a la caja se quedan en la caja.</p>
      <ul>
        {list.map((s) => (
          <li key={s.id}>
            <span>{col.rename?.[s.id]?.name ?? s.title ?? s.name}</span>
            <button
              class="btn sm"
              onClick={() => {
                act((c) => ops.restoreSheet(c, s.id));
                say('La hoja volvió al menú.');
              }}
            >
              Volver a mostrar
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

type MenuItem = { label: string; run: () => void; disabled?: boolean };

/** Botón «⋯» con las opciones de una hoja. Se cierra al elegir, al tocar fuera o con Escape. */
function MoreMenu({ items, name }: { items: MenuItem[]; name: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        ref.current?.querySelector<HTMLButtonElement>('.more-btn')?.focus();
      }
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    ref.current?.querySelector<HTMLButtonElement>('.more-menu button:not(:disabled)')?.focus();
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  if (!items.length) return null;
  return (
    <div class="more" ref={ref}>
      <button
        class="more-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Opciones de ${name}`}
        title="Opciones de esta hoja"
        onClick={() => setOpen(!open)}
      >
        ⋯
      </button>
      {open && (
        <div class="more-menu" role="menu" aria-label={`Opciones de ${name}`}>
          {items.map((it) => (
            <button
              key={it.label}
              role="menuitem"
              disabled={it.disabled}
              onClick={() => {
                setOpen(false);
                it.run();
              }}
            >
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function pick(sh: SheetDef | null, key: string) {
  if (!sh || arranging.value !== sh.id) {
    openKey.value = key;
    return;
  }
  if (!picked.value) {
    picked.value = key;
    return;
  }
  if (picked.value === key) {
    picked.value = '';
    return;
  }
  const a = picked.value;
  picked.value = '';
  act((c) => {
    ops.swapSlots(c, sh, a, key);
  });
}

function Strip({ sl, theme }: { sl: Slot[]; theme: string }) {
  const on = sl.map((s) => isOwned(alias.value, collection.value, s.key));
  return (
    <div class={`strip sm ${theme}`} style={{ '--n': sl.length }} aria-label={`${on.filter(Boolean).length} de ${sl.length}`}>
      {sl.map((s, i) => (
        <i key={s.slotKey} class={on[i] ? 'on' : ''} title={s.card.n} />
      ))}
    </div>
  );
}

function Rows({ sl }: { sl: Slot[] }) {
  const rows: string[] = [];
  for (const s of sl) if (s.row && !rows.includes(s.row)) rows.push(s.row);
  if (!rows.length) return null;
  return (
    <ol class="rows">
      {rows.map((t, i) => (
        <li key={t}>
          <b>Fila {i + 1}:</b> {t}
        </li>
      ))}
    </ol>
  );
}

function SheetSection({ sh }: { sh: SheetDef }) {
  const col = collection.value;
  const sl = slots(sh, col);
  const n = sheetCount(alias.value, sh, col);
  const missKeys = sl.filter((s) => !isOwned(alias.value, col, s.key)).map((s) => s.key);
  const miss = sumKeys(col, prices.value, alias.value, missKeys);
  const isArr = arranging.value === sh.id;
  const isPrev = previewing.value.has(sh.id);
  const isSel = selecting.value === sh.id;
  const alts = sl.filter((s) => s.isAlt);
  const custom = !sh.fixed;
  // En las hojas fijas también se agregan cartas (van al final); el tope cuenta solo las agregadas.
  const added = custom ? sh.cards.length : ((col.extra ?? []).find((e) => e.id === sh.id)?.cards.length ?? 0);
  const canAdd = added < MAX_CARDS;
  const sid = custom ? sh.id.slice(2) : sh.id;

  type Cell = { kind: 'slot'; s: Slot } | { kind: 'add' } | { kind: 'blank' };
  const cells: Cell[] = sl.map((s) => ({ kind: 'slot', s }));
  if (!isArr && !isPrev && !isSel && (sl.length % POCKETS !== 0 || !sl.length)) cells.push({ kind: 'add' });
  const pages: Cell[][] = [];
  for (let i = 0; i < cells.length; i += POCKETS) {
    const pg = cells.slice(i, i + POCKETS);
    while (pg.length < POCKETS) pg.push({ kind: 'blank' });
    pages.push(pg);
  }
  const big = sh.cards.length > POCKETS;
  const pageLabel = (i: number) => {
    if (sh.id === 'p') {
      const a = sl[i * POCKETS]?.card.label?.split('/')[0];
      const b = sl[Math.min(sl.length, (i + 1) * POCKETS) - 1]?.card.label?.split('/')[0];
      return a && b ? `Hoja ${i + 1} · ${a}–${b}` : a ? `Hoja ${i + 1} · desde ${a}` : `Hoja ${i + 1}`;
    }
    return (sh.pageLabel ?? sh.name) + (big ? ` · hoja ${i + 1}` : '');
  };

  const togglePreview = () => {
    const s = new Set(previewing.value);
    if (s.has(sh.id)) s.delete(sh.id);
    else {
      s.add(sh.id);
      stopSelect();
      if (isArr) arranging.value = '';
    }
    previewing.value = s;
  };
  const toggleArrange = () => {
    stopSelect();
    picked.value = '';
    arranging.value = isArr ? '' : sh.id;
    if (!isArr && isPrev) {
      const s = new Set(previewing.value);
      s.delete(sh.id);
      previewing.value = s;
    }
  };
  const menu: MenuItem[] = [];
  menu.push({
    label: canAdd ? 'Añadir carta' : 'Añadir carta (hoja llena)',
    run: () => (formView.value = { kind: 'card', sid }),
    disabled: !canAdd,
  });
  if (custom) {
    menu.push({
      label: 'Editar o quitar hoja',
      run: () => (formView.value = { kind: 'sheet', sid }),
    });
  } else
    menu.push({
      label: 'Editar o quitar hoja',
      run: () => (formView.value = { kind: 'sheet', fixed: sh.id }),
    });
  if (sl.length) {
    menu.push({
      label: isSel ? 'Terminar de seleccionar' : 'Seleccionar varias',
      run: () => {
        if (isSel) return stopSelect();
        arranging.value = '';
        picked.value = '';
        if (isPrev) togglePreview();
        startSelect(sh.id);
      },
    });
    menu.push({
      label: 'Compartir hoja',
      run: () => (sharing.value = sh.id),
    });
    menu.push({
      label: isPrev ? 'Ver mi progreso' : 'Ver completa',
      run: togglePreview,
    });
    if (sh.id !== 'p')
      menu.push({
        label: isArr ? 'Terminar de ordenar' : 'Ordenar bolsillos',
        run: toggleArrange,
      });
    if (sh.fixed && collection.value.order[sh.id])
      menu.push({
        label: 'Volver al orden original',
        run: () => act((c) => ops.resetOrder(c, sh.id)),
      });
  }
  // Orden de las hojas en el menú.
  const all = sheets.value;
  const at = all.findIndex((s) => s.id === sh.id);
  if (at > 0) menu.push({ label: '◀ Mover hoja antes', run: () => act((c) => void ops.moveSheet(c, all, sh.id, -1)) });
  if (at >= 0 && at < all.length - 1)
    menu.push({ label: 'Mover hoja después ▶', run: () => act((c) => void ops.moveSheet(c, all, sh.id, 1)) });
  if (col.sheetOrder?.length)
    menu.push({
      label: 'Volver al orden de hojas de siempre',
      run: () => act((c) => ops.resetSheetOrder(c)),
    });

  return (
    <section id={secId(sh.id)} class={`sheet-view${isArr ? ' arranging' : ''}${pages.length === 1 ? ' one' : ''}`}>
      <div class="section-head">
        <div>
          <div class="sh-title">
            <h2>{sh.title ?? sh.name}</h2>
            <MoreMenu items={menu} name={sh.title ?? sh.name} />
          </div>
          <p class="sh-stat">
            <span class={sh.theme}>
              {n} de {sl.length}
            </span>
            {' · '}
            {sl.length ? (
              missKeys.length ? (
                <>
                  lo que falta, unos <strong>{money(miss.t)}</strong>
                  {miss.none ? ` (sin contar ${miss.none} sin precio)` : ''}
                </>
              ) : (
                '¡Completa!'
              )
            ) : (
              'todavía sin cartas: «⋯» → «Añadir carta»'
            )}
          </p>
          {sl.length > 0 && <Strip sl={sl} theme={sh.theme} />}
          <Desc extra={sl.some((s) => s.row) ? <Rows sl={sl} /> : undefined}>
            {sh.desc || (custom ? 'Hoja creada por ti.' : '')}
            {alts.map((s) => (
              <span key={s.slotKey}>
                {' '}
                En el bolsillo de {s.base.n} estás probando <strong>{s.card.n}</strong>
                {s.card.num ? ` ${s.card.num}` : ''}.
              </span>
            ))}
          </Desc>
        </div>
      </div>
      {isArr && (
        <p class="arr-hint" role="status">
          <span>
            {picked.value
              ? 'Ahora toca el bolsillo con el que la quieres intercambiar (o la misma carta para soltarla).'
              : 'Toca una carta y luego otra: se cambian de bolsillo.'}
          </span>
          <button class="btn sm primary" onClick={toggleArrange}>
            ✓ Listo
          </button>
        </p>
      )}
      {isPrev && (
        <p class="arr-hint">
          <span>Vista previa: así se vería esta hoja con todas las cartas. No cambia nada de tu colección.</span>
          <button class="btn sm" onClick={togglePreview}>
            Ver mi progreso
          </button>
        </p>
      )}
      <div class={sh.id === 'p' ? 'binder' : 'us-pages'}>
        {pages.map((pg, i) => (
          <div class="page single" key={i}>
            <div class="page-label">{pageLabel(i)}</div>
            <div class="pockets">
              {pg.map((cell, j) =>
                cell.kind === 'slot' ? (
                  <Pocket
                    key={cell.s.slotKey}
                    k={cell.s.key}
                    card={cell.s.card}
                    theme={sh.theme}
                    slot={cell.s}
                    preview={isPrev}
                    picked={isArr && picked.value === cell.s.key}
                    checked={isSel ? selected.value.has(cell.s.slotKey) : undefined}
                    onPick={(k) => (isSel ? toggleSel(cell.s.slotKey) : pick(sh, k))}
                  />
                ) : cell.kind === 'add' ? (
                  <button
                    key="add"
                    class="pocket addp"
                    disabled={!canAdd}
                    onClick={() => (formView.value = { kind: 'card', sid })}
                  >
                    <b aria-hidden="true">+</b>
                    {canAdd ? 'Añadir carta' : 'Hoja llena'}
                  </button>
                ) : (
                  <div key={`b${j}`} class="pocket blank" aria-hidden="true" />
                ),
              )}
            </div>
          </div>
        ))}
      </div>
      {isSel && <SelBar keys={sl.map((s) => s.slotKey)} sheet={sh} />}
    </section>
  );
}

const boxFilter = signal<'all' | 'dupe' | Deal>('all');
const boxCopied = signal('');
const boxInfo = signal(false);

function BoxSection() {
  const col = collection.value;
  const dupes = boxDupes(sheets.value, col, alias.value);
  const nDupe = Object.keys(dupes).length;
  const nTrade = col.box.filter((b) => b.deal === 'trade').length;
  const nSell = col.box.filter((b) => b.deal === 'sell').length;
  let f = boxFilter.value;
  if ((f === 'dupe' && !nDupe) || (f === 'trade' && !nTrade) || (f === 'sell' && !nSell)) f = 'all';
  const B = f === 'all' ? col.box : f === 'dupe' ? col.box.filter((b) => dupes[b.id]) : col.box.filter((b) => b.deal === f);
  const isSel = selecting.value === 'box';
  const full = col.box.length >= MAX_BOX;
  const add = () => (formView.value = { kind: 'box' });
  // Al cambiar el filtro se suelta lo elegido: así nunca queda seleccionada una carta que no se ve.
  const filter = (v: typeof f) => {
    boxFilter.value = v;
    if (isSel) selected.value = new Set();
  };
  async function copyDeal(d: Deal) {
    try {
      await navigator.clipboard.writeText(dealText(col, prices.value, alias.value, d));
      boxCopied.value = 'Copiada';
    } catch {
      boxCopied.value = 'No se pudo copiar';
    }
    setTimeout(() => (boxCopied.value = ''), 1800);
  }
  const val = sumKeys(
    col,
    prices.value,
    alias.value,
    col.box.map((b) => `b:${b.id}`),
  );
  const addTile = !isSel && !full && f === 'all' && (
    <button class="pocket addp" onClick={add}>
      <b aria-hidden="true">+</b>
      Añadir carta
    </button>
  );
  return (
    <section id="s-box" class="sheet-view">
      <div class="section-head">
        <div>
          <div class="sh-title">
            <h2>
              📦 Caja{' '}
              <button
                class="info-btn"
                aria-expanded={boxInfo.value}
                aria-label="Qué es la caja"
                title="Qué es la caja"
                onClick={() => (boxInfo.value = !boxInfo.value)}
              >
                ⓘ
              </button>
            </h2>
            <MoreMenu
              name="la caja"
              items={[
                { label: full ? 'Añadir a la caja (llena)' : 'Añadir a la caja', run: add, disabled: full },
                ...(col.box.length
                  ? [{ label: isSel ? 'Terminar de seleccionar' : 'Seleccionar varias', run: () => (isSel ? stopSelect() : startSelect('box')) }]
                  : []),
              ]}
            />
          </div>
          <p class="sh-stat">
            {col.box.length} {col.box.length === 1 ? 'carta' : 'cartas'}
            {col.box.length ? (
              <>
                {' · '}unos <strong>{money(val.t)}</strong>
                {val.none ? ` (sin contar ${val.none} sin precio)` : ''}
              </>
            ) : null}
          </p>
          {boxInfo.value && (
            <p class="hint">
              Cartas que ya tienes pero que todavía no tienen bolsillo en el binder. Cuentan en lo que tienes. Toca una para darle
              bolsillo, márcala para cambiar o vender, o libérala.
            </p>
          )}
          {nDupe + nTrade + nSell > 0 && (
            <div class="box-tools">
              <div class="chips" role="group" aria-label="Filtrar la caja">
                <button class="chipf" aria-pressed={f === 'all'} onClick={() => filter('all')}>
                  Todas<small>{col.box.length}</small>
                </button>
                {nDupe > 0 && (
                  <button class="chipf" aria-pressed={f === 'dupe'} onClick={() => filter('dupe')}>
                    Repetidas<small>{nDupe}</small>
                  </button>
                )}
                {nTrade > 0 && (
                  <button class="chipf" aria-pressed={f === 'trade'} onClick={() => filter('trade')}>
                    Para cambiar<small>{nTrade}</small>
                  </button>
                )}
                {nSell > 0 && (
                  <button class="chipf" aria-pressed={f === 'sell'} onClick={() => filter('sell')}>
                    Para vender<small>{nSell}</small>
                  </button>
                )}
              </div>
              {(f === 'trade' || f === 'sell') && (
                <button class="btn sm" onClick={() => copyDeal(f as Deal)}>
                  {boxCopied.value || 'Copiar esta lista'}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      {B.length ? (
        <div class="boxgrid">
          {B.map((b) => (
            <Pocket
              key={b.id}
              k={`b:${b.id}`}
              card={b}
              theme="bx"
              dupe={!!dupes[b.id]}
              checked={isSel ? selected.value.has(`b:${b.id}`) : undefined}
              onPick={(k) => (isSel ? toggleSel(k) : (openKey.value = k))}
            />
          ))}
          {addTile}
        </div>
      ) : (
        <>
          <p class="boxempty">La caja está vacía. Añade aquí las cartas sueltas que tienes y todavía no sabes en qué hoja poner.</p>
          <div class="boxgrid">{addTile}</div>
        </>
      )}
      {isSel && B.length > 0 && <SelBar keys={B.map((b) => `b:${b.id}`)} />}
    </section>
  );
}

/** Tira para elegir la hoja a la vista. La elegida se mantiene visible al deslizar la tira. */
/** Desde cuántas entradas en la tira aparece la lista «☰» con todas las hojas. */
const NAV_LIST_FROM = 10;

function Nav({ items, cur }: { items: Array<[string, string, string]>; cur: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const inner = ref.current?.querySelector<HTMLElement>('.nav-in');
    const b = inner?.querySelector<HTMLElement>('.navi[aria-current="true"]');
    if (!inner || !b) return;
    const l = b.offsetLeft;
    const r = l + b.offsetWidth;
    if (l < inner.scrollLeft) inner.scrollLeft = l - 8;
    else if (r > inner.scrollLeft + inner.clientWidth) inner.scrollLeft = r - inner.clientWidth + 8;
  }, [cur]);
  const go = (id: string) => {
    arranging.value = '';
    picked.value = '';
    stopSelect();
    showSheet(id);
    // Si ya bajaste, la hoja nueva empieza justo debajo de la tira.
    requestAnimationFrame(() => {
      const v = document.querySelector('.sheet-view, #s-new');
      if (v && v.getBoundingClientRect().top < 0) v.scrollIntoView({ block: 'start' });
    });
  };
  // Con muchas hojas la tira no alcanza: una lista para saltar directo a cualquiera.
  const many = items.length > NAV_LIST_FROM;
  return (
    <nav class={many ? 'nav nav-many' : 'nav'} aria-label="Elegir hoja" ref={ref}>
      {many && (
        <label class="nav-all" title="Todas las hojas">
          <span aria-hidden="true">☰</span>
          <select aria-label="Ir a una hoja" value={cur} onChange={(e) => go(e.currentTarget.value)}>
            {items.map(([id, label, n]) => (
              <option key={id} value={id}>
                {n ? `${label} · ${n}` : label}
              </option>
            ))}
          </select>
        </label>
      )}
      <div class="nav-in">
        {items.map(([id, label, n]) => (
          <button key={id} class="navi" aria-current={id === cur ? 'true' : undefined} onClick={() => go(id)}>
            {label}
            {n && <small>{n}</small>}
          </button>
        ))}
      </div>
    </nav>
  );
}

/** Primera vez sin datos: empezar de cero, con las hojas de ejemplo o sin ellas. */
function StartFresh() {
  const begin = (blank: boolean) => {
    if (blank)
      act((c) =>
        ops.startBlank(
          c,
          FIXED_SHEETS.map((s) => s.id),
          LISTS.goals.map((g) => g.id),
        ),
      );
    void updateSettings({ started: true });
    say(blank ? 'Listo: colección en blanco. Crea tu primera hoja con «＋ Hoja».' : 'Listo: empieza a llenar las hojas.');
  };
  return (
    <div class="start-fresh">
      <h2>¿Empiezas de cero?</h2>
      <p>
        La app trae {FIXED_SHEETS.length} hojas y unas metas de ejemplo (Pikachu 30C y otras). Puedes empezar con ellas vacías o
        en blanco para armar tus propias hojas. Las de ejemplo se pueden volver a mostrar cuando quieras.
      </p>
      <div class="row">
        <button class="btn primary" onClick={() => begin(true)}>
          Empezar en blanco
        </button>
        <button class="btn" onClick={() => begin(false)}>
          Usar las hojas de ejemplo
        </button>
      </div>
    </div>
  );
}

/** Primera vez que se abre la cuenta en este aparato. */
function Trayendo() {
  const s = syncStatus.value;
  const wait = s === 'syncing' || s === 'pending' || s === 'ok';
  return (
    <section class="panel empty-start">
      <h1>Tu colección</h1>
      {wait ? (
        <p role="status">Trayendo tu colección…</p>
      ) : (
        <>
          <p role="status">Todavía no se pudo traer tu colección. {s === 'offline' ? 'No hay conexión.' : syncMsg.value}</p>
          <div class="row">
            <button class="btn primary" data-sync-tap onClick={() => (s === 'login' ? go('respaldo') : void syncNowFromTap())}>
              {s === 'login' ? 'Volver a entrar' : 'Probar otra vez'}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

export function Coleccion() {
  // Al salir de la pantalla se termina la selección.
  useEffect(() => stopSelect, []);
  // Cuenta recién abierta aquí: hasta no traer lo que tiene, no se ofrece empezar de cero.
  if (isEmpty.value && syncOn.value && !syncLast.value) return <Trayendo />;
  if (isEmpty.value && !settings.value.started)
    return (
      <section class="panel empty-start">
        <h1>Tu colección</h1>
        <p>Todavía no tienes cartas. Empieza de cero, o restaura un respaldo (.json) con tus cartas marcadas, hojas, Caja, precios y fotos.</p>
        <StartFresh />
        <div class="row">
          <button class="btn" onClick={() => go('respaldo')}>
            Restaurar un respaldo
          </button>
          {accountsReady && !syncOn.value && (
            <button class="btn" onClick={() => go('respaldo')}>
              Entrar a mi cuenta
            </button>
          )}
        </div>
      </section>
    );
  const col = collection.value;
  const all = sheets.value;
  const { have, missing } = haveAndMissing(all, col);
  const vh = sumKeys(col, prices.value, alias.value, have);
  const vm = sumKeys(col, prices.value, alias.value, missing);
  const gain = gainOf(col, prices.value, alias.value, have);
  const gt = gainText(gain.paid, gain.now);
  const nav: Array<[string, string, string]> = all.map((s) => [
    s.id,
    s.short ?? s.name,
    `${sheetCount(alias.value, s, col)}/${s.cards.length}`,
  ]);
  nav.push(['box', 'Caja', String(col.box.length)], ['new', '＋ Hoja', '']);
  // La hoja guardada puede ya no existir (la borraste): entonces, la primera.
  const cur = nav.some(([id]) => id === currentSheet.value) ? currentSheet.value : (nav[0]?.[0] ?? 'box');
  const curSheet = all.find((s) => s.id === cur);

  return (
    <>
      <header class="head">
        <h1 class="sr-only">Mi colección</h1>
        <p class="sum">
          <span>
            <strong>{have.length}</strong> {have.length === 1 ? 'carta' : 'cartas'}
          </span>
          <button
            class="sum-val"
            aria-expanded={valueOpen.value}
            title="Ver cómo ha cambiado el valor de tu colección"
            onClick={() => (valueOpen.value = !valueOpen.value)}
          >
            tienes <strong>{money0(vh.t)}</strong> <span aria-hidden="true">📈</span>
          </button>
          <span>
            faltan <strong>{money0(vm.t)}</strong>
          </span>
          <button
            class="info-btn"
            aria-expanded={infoOpen.value}
            aria-label="De dónde salen estos precios"
            title="De dónde salen estos precios"
            onClick={() => (infoOpen.value = !infoOpen.value)}
          >
            ⓘ
          </button>
        </p>
        {gain.n > 0 && (
          <p class={`gain-line ${gt.dir}`}>
            Pagaste <strong>{money(gain.paid)}</strong> por {gain.n === 1 ? '1 carta' : `${gain.n} cartas`}; hoy{' '}
            {gain.n === 1 ? 'vale' : 'valen'} <strong>{money(gain.now)}</strong> · <span class="gain-diff">{gt.text}</span>
          </p>
        )}
        {valueOpen.value && <ValueChart />}
        {infoOpen.value ? (
          <div class="sum-info">
            <p>
              «Tienes» es lo que valen tus cartas y «faltan», lo que costaría completar tus hojas. Precio de mercado de TCGplayer en
              dólares{prices.value.date ? `, al ${fmtDate(prices.value.date)}` : ''}.{' '}
              {vh.none + vm.none
                ? vh.none + vm.none === 1
                  ? '1 carta aún sin precio. '
                  : `${vh.none + vm.none} cartas aún sin precio. `
                : ''}
              Es una referencia, no lo que te pagarían.
            </p>
            {gain.n > 0 && (
              <p>
                «Pagaste» suma lo que anotaste al marcar cada carta como comprada y lo compara con su precio de hoy.
                {gain.noPaid > 0 &&
                  ` ${gain.noPaid === 1 ? '1 carta no entra' : `${gain.noPaid} cartas no entran`} porque no tiene${gain.noPaid === 1 ? '' : 'n'} precio de compra (regalos, cambios o de antes de anotar compras).`}
                {gain.noPrice > 0 && ` ${gain.noPrice === 1 ? '1 carta comprada aún no tiene' : `${gain.noPrice} cartas compradas aún no tienen`} precio de hoy.`}
              </p>
            )}
            <PriceStatus />
          </div>
        ) : (
          (priceRun.value?.running || prices.value.date !== today()) && <PriceStatus />
        )}
        <div class="binder-cta">
          <button class="btn primary" onClick={() => (binderOpen.value = true)}>
            📖 Abrir mi binder
          </button>
        </div>
      </header>
      <Nav items={nav} cur={cur} />
      {curSheet && <SheetSection key={curSheet.id} sh={curSheet} />}
      {cur === 'box' && <BoxSection />}
      {cur === 'new' && (
        <section id="s-new" class="sheet-view">
          <div class="newsheet">
            <h2>Crear una hoja</h2>
            <p class="hint">
              Arma tu propia hoja de 9 bolsillos: un set, un artista, un Pokémon favorito… Le pones nombre y vas añadiendo cartas
              con su número, set y precio. Aparece en el menú, en los totales y en la lista de compras.
            </p>
            {col.custom.length < MAX_SHEETS ? (
              <button class="btn primary us" onClick={() => (formView.value = { kind: 'sheet' })}>
                ＋ Crear hoja
              </button>
            ) : (
              <p class="hint">Llegaste al máximo de {MAX_SHEETS} hojas.</p>
            )}
            <p class="hint">
              ¿Sin ideas?{' '}
              <button class="linkish" onClick={() => (asistOpen.value = 'ideas')}>
                Pídeselas al 🤖 Asistente
              </button>
            </p>
            <HiddenSheets />
          </div>
        </section>
      )}
    </>
  );
}
