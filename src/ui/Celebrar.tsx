// Pequeña celebración al conseguir una carta: un brillo en la ficha y en su bolsillo, y confeti
// cuando con esa carta se completa una hoja. Con «reducir movimiento» solo sale el aviso.

import { signal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { sheetsCompletedBy } from '../model/catalog';
import { alias, collection, openKey, sheets } from '../store';

/** Clave canónica de la carta recién conseguida ('' = ninguna). */
export const justGot = signal('');
/** Hojas que se acaban de completar, para el aviso ('' = ninguna). */
export const completed = signal('');
let glow: ReturnType<typeof setTimeout> | undefined;

/**
 * Cartas recién agregadas a una hoja (clave → cuándo). Agregarla y marcarla enseguida es agregar una
 * carta que ya tenía, no completar la hoja: sin confeti. Pasada una hora cuenta como cualquier faltante.
 */
const added = new Map<string, number>();
const NEW_MS = 3600_000;
export function noteAdded(key: string, now = Date.now()): void {
  added.set(key, now);
}

/** Llamar justo después de marcar como conseguida una carta de una hoja. */
export function celebrate(key: string, now = Date.now()): void {
  justGot.value = alias.value[key] ?? key;
  if (now - (added.get(key) ?? -Infinity) < NEW_MS) return;
  const done = sheetsCompletedBy(sheets.value, collection.value, key);
  if (done.length) completed.value = done.map((s) => `«${s.name}»`).join(' y ');
}

const PIECES = Array.from({ length: 36 }, (_, i) => ({
  left: `${(i * 61) % 100}%`,
  background: ['#F4C430', '#E8505B', '#5CC48A', '#6CA8F0', '#B7A8FF'][i % 5],
  animationDelay: `${((i * 7) % 11) * 90}ms`,
  '--x': `${((i * 53) % 120) - 60}px`,
}));

export function Celebration() {
  const ref = useRef<HTMLDivElement>(null);
  const name = completed.value;
  const got = justGot.value;
  const open = openKey.value;

  // El brillo del bolsillo espera a que se cierre la ficha, para que se alcance a ver.
  useEffect(() => {
    clearTimeout(glow);
    if (got && !open) glow = setTimeout(() => (justGot.value = ''), 1500);
  }, [got, open]);

  // Como «popover» queda por encima de la ficha abierta.
  useEffect(() => {
    if (!name) return;
    ref.current?.showPopover?.();
    const t = setTimeout(() => (completed.value = ''), 3200);
    return () => clearTimeout(t);
  }, [name]);

  if (!name) return null;
  return (
    <div class="party" popover="manual" ref={ref} role="status">
      {PIECES.map((s, i) => (
        <i key={i} style={s} aria-hidden="true" />
      ))}
      <p>
        <b>¡Hoja completa!</b>
        Ya tienes todas las cartas de {name}.
      </p>
    </div>
  );
}
