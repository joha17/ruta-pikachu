// Un bolsillo de la hoja: imagen (oficial o mía) con etiqueta, o la ficha en texto si no hay imagen.

import { DEAL_LABEL } from '../model/box';
import { canon, isOwned, type Slot } from '../model/catalog';
import { money, usd } from '../model/money';
import { cardTitle } from '../model/shop';
import type { BoxCard, CardDef } from '../model/types';
import { alias, collection, openKey, prices } from '../store';
import { checkLoaded, markFailed, useArt } from './art';
import { justGot } from './Celebrar';
import { TrendMark } from './Trend';

interface Props {
  /** Clave de la carta que se ve. */
  k: string;
  card: CardDef | BoxCard;
  theme: string;
  slot?: Slot;
  /** «Ver completa»: todas como si las tuviera. */
  preview?: boolean;
  picked?: boolean;
  /** Caja: ya la tengo en una hoja (o es otra copia de una carta de la caja). */
  dupe?: boolean;
  /** Modo «Seleccionar varias»: elegida o no (sin valor = fuera de ese modo). */
  checked?: boolean;
  onPick: (key: string) => void;
}

export function Pocket({ k, card, theme, slot, preview, picked, dupe, checked, onPick }: Props) {
  const c = card as CardDef & BoxCard;
  const isBox = k.startsWith('b:');
  const ownReal = isOwned(alias.value, collection.value, k);
  const own = preview || ownReal;
  const price = usd(collection.value, prices.value, alias.value, k);
  const art = useArt(k, c.tcg, 'low');
  const title = cardTitle(c);
  const nAlts = slot?.base.alts?.length ?? 0;
  const deal = isBox ? (card as BoxCard).deal : undefined;
  const boxTag =
    deal || dupe ? (
      <span class={`vtag deal ${deal ?? 'dupe'}`} title={deal ? DEAL_LABEL[deal] : 'Repetida: ya la tienes'}>
        {deal === 'trade' ? '⇄ Cambio' : deal === 'sell' ? '$ Venta' : 'Repetida'}
      </span>
    ) : null;
  const vtag = isBox ? boxTag : nAlts ? (
    slot!.isAlt ? (
      <span class="vtag alt" title="Estás probando una variante en este bolsillo">
        Variante
      </span>
    ) : (
      <span class="vtag" title={`Este bolsillo tiene ${nAlts + 1} opciones`}>
        ⇄ {nAlts + 1}
      </span>
    )
  ) : null;
  const cls = [
    'pocket',
    theme,
    own ? 'has' : 'miss',
    c.star ? 'star' : '',
    art.src ? 'photo' : '',
    picked ? 'picked' : '',
    checked ? 'checked' : '',
    justGot.value && !openKey.value && justGot.value === canon(alias.value, k) ? 'just' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const selecting = checked !== undefined;
  const label = `${selecting ? 'Seleccionar' : 'Abrir ficha de'} ${title}${isBox ? `, en la caja${deal ? `, ${DEAL_LABEL[deal].toLowerCase()}` : dupe ? ', repetida' : ''}` : ownReal ? ', la tienes' : ', te falta'}${price != null ? `, ${money(price)}` : ''}`;
  const tick = own && !preview ? <span class="tick" aria-hidden="true">✓</span> : null;
  const check = selecting ? <span class="selmark" aria-hidden="true">{checked ? '✓' : ''}</span> : null;
  const midText = deal === 'trade' ? '⇄ Para cambiar' : deal === 'sell' ? '$ Para vender' : isBox && dupe ? 'Repetida' : '';

  if (art.src)
    return (
      <button class={cls} data-key={k} aria-label={label} aria-pressed={checked} onClick={() => onPick(k)}>
        {check}
        {vtag}
        <img
          src={art.src}
          alt=""
          loading="lazy"
          decoding="async"
          referrerpolicy="no-referrer"
          onError={() => art.kind === 'official' && markFailed(art.src!)}
          onLoad={(e) => art.kind === 'official' && checkLoaded(e.currentTarget)}
        />
        {tick}
        <span class="badge">
          {c.short || c.n}
          <em>
            {money(price)}
            <TrendMark k={k} />
          </em>
        </span>
      </button>
    );

  // Sin imagen: solo lo que la identifica (nombre, número y precio); lo demás está en la ficha.
  const foot = isBox ? c.graded || (c.lang === 'ja' ? 'Japonés' : '') : '';
  const line = c.num || c.set || '';
  return (
    <button class={cls} data-key={k} aria-label={label} aria-pressed={checked} onClick={() => onPick(k)}>
      {check}
      {!isBox && vtag}
      {tick}
      {c.label ? (
        <span class="no">
          {c.label.split('/')[0]}
          <small>/{c.label.split('/')[1]}</small>
        </span>
      ) : (
        <span class="nm">{c.n}</span>
      )}
      {midText && <span class={`mid${deal || dupe ? ` deal-${deal ?? 'dupe'}` : ''}`}>{midText}</span>}
      <span class="foot">
        {foot && <span>{foot}</span>}
        <span class="set">
          {line}
        </span>
        <b class="px">
          {money(price)}
          <TrendMark k={k} />
        </b>
      </span>
    </button>
  );
}
