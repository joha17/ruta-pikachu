// «Salir de la cuenta» / «Desconectar»: el aparato queda en blanco. Antes sube lo último y avisa
// de lo que solo está aquí (cambios sin subir, fotos propias, claves), con un respaldo a mano.

import { useEffect, useState } from 'preact/hooks';
import { download, makeBackup, markBackedUp } from '../backup';
import { isNative } from '../native';
import { nube } from '../nube';
import { claudeCfg, loadClaudeCfg } from '../scan/claude';
import { leave, photosOnlyHere, syncDest, syncMsg, syncNow, syncNowFromTap, syncStatus } from '../sync/engine';
import { go } from '../ui/router';

export function Salir({ onCancel }: { onCancel: () => void }) {
  const [busy, setBusy] = useState<'' | 'subir' | 'respaldo' | 'salir'>('subir');
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState('');
  const account = syncDest.value === 'cuenta';
  const place = account ? 'tu cuenta' : 'tu Google Drive';
  // Este mensaje ya se vio: solo entonces se puede salir perdiendo lo que no subió.
  const [unsynced, setUnsynced] = useState(false);
  const [photos, setPhotos] = useState(0);

  async function upload(fn: () => Promise<void>): Promise<boolean> {
    setBusy('subir');
    await fn();
    const ok = syncStatus.value === 'ok';
    setUnsynced(!ok);
    setPhotos(await photosOnlyHere());
    setBusy('');
    return ok;
  }
  useEffect(() => {
    void loadClaudeCfg();
    void upload(syncNow);
  }, []);

  async function backup() {
    setBusy('respaldo');
    setErr('');
    try {
      if (await download((await makeBackup()).file)) {
        await markBackedUp();
        setSaved(true);
      }
    } catch (e) {
      setErr(`No se pudo hacer el respaldo: ${e instanceof Error ? e.message : String(e)}`);
    }
    setBusy('');
  }

  async function out() {
    // Pudo cambiar algo mientras se leía el aviso.
    if (!unsynced && !(await upload(syncNow))) return;
    setBusy('salir');
    try {
      await leave();
      go('');
      location.reload();
    } catch (e) {
      setErr(`No se pudo vaciar este aparato: ${e instanceof Error ? e.message : String(e)}`);
      setBusy('');
    }
  }

  const keys = [claudeCfg.value.key && 'tu clave de Claude', nube.value?.token && 'el token de GitHub de los avisos de Telegram'].filter(Boolean).join(' y ');

  return (
    <div class="sync-ask">
      <p>
        <b>Este aparato queda en blanco.</b> Tus cartas, hojas y fotos siguen en {place}: al volver a {account ? 'entrar' : 'conectar'}, regresan.
      </p>
      {busy === 'subir' && <p class="hint">Subiendo lo último…</p>}
      {unsynced && !busy && (
        <p class="msg warn">
          No se pudo subir lo último, así que los cambios recientes se perderían. {syncMsg.value}{' '}
          <button class="linkbtn" data-sync-tap onClick={() => void upload(syncNowFromTap)}>
            Reintentar
          </button>
        </p>
      )}
      {photos > 0 && (
        <p class="msg warn">
          {photos === 1 ? 'Tienes 1 foto propia que solo está' : `Tienes ${photos} fotos propias que solo están`} en este aparato y se {photos === 1 ? 'borraría' : 'borrarían'}. Guarda
          un respaldo para no perder{photos === 1 ? 'la' : 'las'}.
        </p>
      )}
      <p class="hint">
        También se borra de aquí el historial de precios de este aparato{keys && `, y ${keys}`}. El respaldo guarda todo menos las claves.
      </p>
      {saved && <p class="msg ok">{isNative ? 'Respaldo enviado. Revisa que haya quedado guardado antes de salir.' : 'Respaldo descargado. Revisa que esté en tus descargas antes de salir.'}</p>}
      {err && <p class="msg warn">{err}</p>}
      <div class="row">
        <button class="btn" disabled={!!busy} onClick={() => void backup()}>
          {busy === 'respaldo' ? 'Guardando…' : '⬇ Guardar un respaldo'}
        </button>
        <button class="btn danger" disabled={!!busy} onClick={() => void out()}>
          {busy === 'salir' ? 'Saliendo…' : unsynced ? 'Salir y perder esos cambios' : 'Salir y vaciar este aparato'}
        </button>
        <button class="btn quiet" disabled={busy === 'salir'} onClick={onCancel}>
          No
        </button>
      </div>
    </div>
  );
}
