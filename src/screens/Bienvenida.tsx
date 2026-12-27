// Lo primero que se ve en un aparato en blanco: entrar, crear una cuenta o usar la app sin cuenta.

import { computed } from '@preact/signals';
import { useState } from 'preact/hooks';
import { isEmpty, settings, updateSettings } from '../store';
import { syncLoaded, syncOn } from '../sync/engine';
import { accountsReady } from '../sync/firebase';
import { go, route } from '../ui/router';
import { Entrar } from './Cuenta';

/** Enlaces compartidos y respaldos: se abren sin pedir entrar. */
const OPEN = new Set(['ver', 'seguir', 'respaldo']);

/** Aparato en blanco, sin cuenta ni Drive, y todavía no eligió usarlo sin cuenta. */
export const needsWelcome = computed(
  () => accountsReady && syncLoaded.value && !syncOn.value && isEmpty.value && !settings.value.started && !settings.value.local && !OPEN.has(route.value),
);

export function Bienvenida() {
  const [ask, setAsk] = useState(false);
  return (
    <main class="wrap welcome">
      <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" width={64} height={64} />
      <h1>Ruta Pikachu</h1>
      <section class="panel" aria-label="Entrar o crear una cuenta">
        <Entrar />
      </section>
      {!ask ? (
        <button class="linkbtn" onClick={() => setAsk(true)}>
          Usar sin cuenta
        </button>
      ) : (
        <div class="sync-ask">
          <p>
            <b>Tus cartas quedarían solo en este aparato.</b> Si lo pierdes o borras los datos del navegador, se pierden. Puedes crear la cuenta después, en Ajustes, y
            tus cartas pasan a ella.
          </p>
          <div class="row">
            <button class="btn" onClick={() => void updateSettings({ local: true })}>
              Usar sin cuenta
            </button>
            <button class="btn quiet" onClick={() => setAsk(false)}>
              No
            </button>
          </div>
        </div>
      )}
      <button class="linkbtn" onClick={() => go('respaldo')}>
        Restaurar un respaldo
      </button>
      <a href={`${import.meta.env.BASE_URL}privacidad.html`} target="_blank" rel="noopener">
        Privacidad
      </a>
    </main>
  );
}
