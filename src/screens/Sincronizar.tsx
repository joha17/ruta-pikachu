// Panel «Sincronizar» (en la pantalla Respaldo) y el indicador de arriba.

import { useEffect, useState } from 'preact/hooks';
import { say } from '../actions';
import { accountsReady } from '../sync/firebase';
import { go } from '../ui/router';
import { BorrarCuenta, Entrar } from './Cuenta';
import { Salir } from './Salir';
import { copySummary, type DailyCopy } from '../model/copies';
import { fmtDate } from '../model/money';
import {
  driveCopies,
  importDrive,
  readCopy,
  refreshCopies,
  restoreCopy,
  syncAccount,
  syncConfigured,
  syncDest,
  syncLast,
  syncMsg,
  syncNowFromTap,
  syncStatus,
  type SyncStatus,
} from '../sync/engine';

const LABEL: Record<SyncStatus, string> = {
  off: 'Apagada',
  ok: 'Sincronizado',
  pending: 'Subiendo en unos segundos',
  syncing: 'Sincronizando…',
  offline: 'Sin conexión',
  login: 'En pausa: falta reconectar',
  error: 'No se pudo sincronizar',
};

/** «hoy 14:32», «ayer 09:10», «12 nov 18:05». */
export function cuando(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  const hora = d.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
  const hoy = new Date();
  const ayer = new Date(hoy.getTime() - 864e5);
  if (d.toDateString() === hoy.toDateString()) return `hoy ${hora}`;
  if (d.toDateString() === ayer.toDateString()) return `ayer ${hora}`;
  return `${d.toLocaleDateString('es', { day: 'numeric', month: 'short' })} ${hora}`;
}

/** Indicador de arriba. Tocarlo lleva al panel (o renueva la sesión si está en pausa). */
export function SyncChip() {
  const s = syncStatus.value;
  if (s === 'off') return null;
  const cls = s === 'ok' ? ' ok' : s === 'syncing' ? '' : ' warn';
  // Todo al día: solo la nube, sin texto. Los demás estados sí se explican.
  const short = s === 'ok' ? '' : s === 'syncing' ? 'Sincronizando…' : s === 'pending' ? 'Por subir' : s === 'offline' ? 'Sin conexión' : s === 'login' ? 'Reconectar' : 'Error, se reintenta';
  const title = `${syncDest.value === 'cuenta' ? 'Tu cuenta' : 'Google Drive'}: ${LABEL[s]}${syncLast.value ? ` · última vez ${cuando(syncLast.value)}` : ''}`;
  return (
    <button
      class={`chip sync-chip${cls}`}
      data-sync-tap
      title={title}
      aria-label={title}
      onClick={() => (s === 'login' && syncDest.value === 'drive' ? void syncNowFromTap() : go('respaldo'))}
    >
      ☁{short && <span class="sync-txt"> {short}</span>}
    </button>
  );
}

/** Copias diarias automáticas en Drive: ver y volver a una. */
function Copias() {
  const [open, setOpen] = useState<{ id: string; day: string; copy?: DailyCopy; err?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void refreshCopies();
  }, []);
  const list = driveCopies.value;

  async function pick(id: string, day: string) {
    setOpen({ id, day });
    try {
      setOpen({ id, day, copy: await readCopy(id) });
    } catch (e) {
      setOpen({ id, day, err: e instanceof Error ? e.message : String(e) });
    }
  }

  async function restore() {
    if (!open?.copy) return;
    setBusy(true);
    try {
      await restoreCopy(open.copy);
      say(`Listo: tu colección volvió a como estaba el ${fmtDate(open.day)}.`);
      setOpen(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="copias">
      <h4>Copias diarias</h4>
      <p class="hint">
        Cada día que sincronizas se guarda sola una copia de tu colección (cartas, hojas, caja, metas y avisos), y quedan las últimas 7. Sirve para volver atrás si
        borras algo por error. Las fotos y los precios no cambian al volver.
      </p>
      {list.length ? (
        <ul>
          {list.map((c) => (
            <li key={c.id}>
              <button class="btn sm quiet" aria-expanded={open?.id === c.id} onClick={() => (open?.id === c.id ? setOpen(null) : void pick(c.id, c.day))}>
                {fmtDate(c.day)}
              </button>
              {open?.id === c.id && (
                <div class="copia-ok">
                  {open.err ? (
                    <p class="msg warn">{open.err}</p>
                  ) : !open.copy ? (
                    <p class="hint">Abriendo la copia…</p>
                  ) : (
                    <>
                      <p class="msg warn">
                        Copia del {fmtDate(c.day)}: {copySummary(open.copy.collection)}. ¿Volver tu colección a como estaba ese día? Lo que hiciste después se pierde, también
                        en tus otros aparatos.
                      </p>
                      <div class="row">
                        <button class="btn danger" disabled={busy} onClick={() => void restore()}>
                          Sí, volver a esta copia
                        </button>
                        <button class="btn quiet" onClick={() => setOpen(null)}>
                          No
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p class="hint">Todavía no hay copias. La primera se guarda en la próxima sincronización.</p>
      )}
    </div>
  );
}

/** Drive ya no se ofrece: quien lo usa pasa su colección a una cuenta. */
function PasarACuenta({ busy, run }: { busy: boolean; run: (fn: () => Promise<void>, done?: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  // Sin lo último de Drive se perderían cambios o fotos de otros aparatos.
  const [skip, setSkip] = useState(false);
  const ready = syncStatus.value === 'ok' || skip;
  return (
    <div class="sync-ask">
      <p>
        <b>Google Drive se va a quitar de la app.</b> Pasa tu colección a una cuenta: se van tus cartas, hojas, precios y fotos, y nada se borra de este aparato ni de
        Drive. Hazlo en cada uno de tus aparatos, con la misma cuenta.
      </p>
      {!open ? (
        <div class="row">
          <button class="btn primary" aria-expanded={false} onClick={() => setOpen(true)}>
            Pasar a una cuenta
          </button>
        </div>
      ) : ready ? (
        <Entrar />
      ) : (
        <>
          <p class="hint">Primero hay que traer lo último que guardaste en Drive.</p>
          <div class="row">
            <button class="btn primary" data-sync-tap disabled={busy || syncStatus.value === 'syncing'} onClick={() => void run(syncNowFromTap)}>
              {busy || syncStatus.value === 'syncing' ? 'Trayendo…' : 'Traer lo último de Drive'}
            </button>
            <button class="btn quiet" onClick={() => setSkip(true)}>
              Seguir solo con lo de este aparato
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/** Desde la cuenta: juntar lo que quedó en Google Drive. */
function TraerDeDrive() {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function bring() {
    setBusy(true);
    setErr('');
    try {
      await importDrive();
      say('Listo: lo que tenías en Google Drive ya está en tu cuenta.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  }
  return (
    <details class="acc-del">
      <summary>¿Tenías tu colección en Google Drive?</summary>
      <p class="hint">Se junta con la de tu cuenta: cartas, hojas y fotos. Si una misma cosa es distinta, gana el cambio más reciente. En Drive no se borra nada.</p>
      {err && (
        <p class="msg warn" role="status">
          {err}
        </p>
      )}
      <button class="btn" data-sync-tap disabled={busy} onClick={() => void bring()}>
        {busy ? 'Trayendo…' : 'Traer de Google Drive'}
      </button>
    </details>
  );
}

export function Sincronizar() {
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(false);
  const s = syncStatus.value;
  const account = syncDest.value === 'cuenta';

  async function run(fn: () => Promise<void>, done?: string) {
    setBusy(true);
    try {
      await fn();
      if (done) say(done);
    } catch {
      /* el mensaje queda en el panel */
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="panel sync">
      <h3>Sincronizar tus aparatos</h3>
      <p>
        Lo que agregues en el celular aparece en la computadora, y al revés. Sin conexión sigue funcionando igual y se pone al día después.{' '}
        <a href={`${import.meta.env.BASE_URL}privacidad.html`} target="_blank" rel="noopener">
          Privacidad
        </a>
      </p>
      {s === 'off' ? (
        <>
          {accountsReady ? <Entrar /> : <p class="msg warn">Las cuentas no están configuradas en esta versión de la app.</p>}
          <p class="hint">
            Es opcional: sin esto, tu colección se queda solo en este aparato. Si los dos aparatos ya tenían cartas, se juntan; si una misma cosa es distinta, gana lo
            que ya estaba guardado.
          </p>
        </>
      ) : (
        <>
          {!account && accountsReady && <PasarACuenta busy={busy} run={run} />}
          {account && (
            <p>
              Cuenta: <b class="acc-mail">{syncAccount.value}</b>
            </p>
          )}
          <p class={`msg${s === 'ok' ? ' ok' : s === 'syncing' ? '' : ' warn'}`} role="status">
            Estado: <b>{LABEL[s]}</b>
            {syncLast.value && ` · última sincronización ${cuando(syncLast.value)}`}
          </p>
          {syncMsg.value && <p class={`msg${s === 'ok' ? '' : ' warn'}`}>{syncMsg.value}</p>}
          {s === 'login' && account && <Entrar again />}
          {s === 'login' && !account && (
            <p class="hint">Por seguridad, Google da una sesión de una hora. Tus cambios se guardan aquí mientras tanto y suben solos apenas se renueva.</p>
          )}
          <p class="hint">
            Es automática: cada cambio se sube solo a los pocos segundos, y al abrir o volver a la app se baja lo de tus otros aparatos. La nube ☁ de arriba dice
            cómo va: sola = todo al día.
          </p>
          <div class="row">
            {!(s === 'login' && account) && (
              <button class="btn primary" data-sync-tap disabled={busy || s === 'syncing'} onClick={() => void run(syncNowFromTap)}>
                {s === 'syncing' ? 'Sincronizando…' : s === 'login' ? 'Reconectar con Google' : 'Sincronizar ahora'}
              </button>
            )}
            <button class="btn quiet" disabled={busy} data-sync-tap aria-expanded={ask} onClick={() => setAsk(!ask)}>
              {account ? 'Salir de la cuenta' : 'Desconectar'}
            </button>
          </div>
          {ask && <Salir onCancel={() => setAsk(false)} />}
          <p class="hint">
            La clave de Claude y el tema no se sincronizan: cada aparato tiene los suyos. Los precios sí: por carta se queda el más reciente.
          </p>
          <Copias />
          {account && syncConfigured && <TraerDeDrive />}
          {account && <BorrarCuenta />}
        </>
      )}
    </div>
  );
}
