// Entrar, crear una cuenta, recuperar la clave y borrar la cuenta (dentro del panel Sincronizar).

import { useState } from 'preact/hooks';
import { say } from '../actions';
import { GOOGLE_CLIENT_ID } from '../sync/drive';
import { connectAccount, deleteAccount, syncAccount, syncStatus } from '../sync/engine';
import { resetPassword, signInEmail, signInGoogle, signUp, type Session } from '../sync/firebase';

const MIN_PASSWORD = 8;
const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** `again`: la sesión de una cuenta ya abierta terminó y hay que volver a entrar. */
export function Entrar({ again = false, onDone }: { again?: boolean; onDone?: () => void }) {
  const [mode, setMode] = useState<'entrar' | 'crear' | 'clave'>('entrar');
  const [email, setEmail] = useState(again ? syncAccount.value : '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  function change(m: typeof mode) {
    setMode(m);
    setMsg(null);
  }

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      setMsg({ ok: false, text: msgOf(e) });
    } finally {
      setBusy(false);
    }
  }

  async function enter(get: () => Promise<Session>, done: string) {
    const s = await get();
    await connectAccount(s);
    // Si la base de datos falló, el panel ya lo explica: no decir que quedó guardado.
    if (syncStatus.value === 'ok') say(done);
    onDone?.();
  }

  function submit(e: Event) {
    e.preventDefault();
    const mail = email.trim();
    if (mode === 'clave')
      return void run(async () => {
        await resetPassword(mail);
        setMsg({ ok: true, text: `Si ${mail} tiene una cuenta, le llegará un correo para cambiar la clave. Mira también en spam.` });
      });
    if (mode === 'crear' && password.length < MIN_PASSWORD) return setMsg({ ok: false, text: `La clave debe tener al menos ${MIN_PASSWORD} caracteres.` });
    void run(() =>
      mode === 'crear'
        ? enter(() => signUp(mail, password), 'Cuenta creada. Tu colección ya se guarda en ella.')
        : enter(() => signInEmail(mail, password), 'Listo: este aparato ya se sincroniza con tu cuenta.'),
    );
  }

  return (
    <form class="acc" onSubmit={submit}>
      {!again && <p>Sin usar Google Drive: tu colección se guarda en tu cuenta y la abres en cualquier aparato. Tus fotos propias se quedan en cada aparato.</p>}
      <label>
        Correo
        <input type="email" autocomplete="email" required value={email} onInput={(e) => setEmail(e.currentTarget.value)} />
      </label>
      {mode !== 'clave' && (
        <label>
          Clave
          <input
            type="password"
            autocomplete={mode === 'crear' ? 'new-password' : 'current-password'}
            required
            value={password}
            onInput={(e) => setPassword(e.currentTarget.value)}
          />
        </label>
      )}
      {mode === 'crear' && <p class="hint">Al menos {MIN_PASSWORD} caracteres. No uses la misma clave de tu correo.</p>}
      {msg && (
        <p class={`msg ${msg.ok ? 'ok' : 'warn'}`} role="status">
          {msg.text}
        </p>
      )}
      <div class="row">
        <button class="btn primary" type="submit" disabled={busy}>
          {busy ? 'Un momento…' : mode === 'crear' ? 'Crear cuenta' : mode === 'clave' ? 'Enviar correo' : 'Entrar'}
        </button>
        {mode !== 'clave' && GOOGLE_CLIENT_ID && (
          <button class="btn" type="button" data-sync-tap disabled={busy} onClick={() => void run(() => enter(signInGoogle, 'Listo: este aparato ya se sincroniza con tu cuenta.'))}>
            Entrar con Google
          </button>
        )}
      </div>
      <div class="acc-links">
        {mode !== 'entrar' && (
          <button class="linkbtn" type="button" onClick={() => change('entrar')}>
            Ya tengo cuenta
          </button>
        )}
        {mode !== 'crear' && !again && (
          <button class="linkbtn" type="button" onClick={() => change('crear')}>
            Crear una cuenta
          </button>
        )}
        {mode === 'entrar' && (
          <button class="linkbtn" type="button" onClick={() => change('clave')}>
            Olvidé mi clave
          </button>
        )}
      </div>
    </form>
  );
}

/** Pide entrar otra vez (con clave o Google) y borra la cuenta con todo lo guardado en la nube. */
export function BorrarCuenta() {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function run(get: () => Promise<Session>) {
    setBusy(true);
    setErr('');
    try {
      await deleteAccount(await get());
      say('Tu cuenta se borró. La colección sigue en este aparato.');
    } catch (e) {
      setErr(msgOf(e));
      setBusy(false);
    }
  }

  return (
    <details class="acc-del">
      <summary>Borrar mi cuenta</summary>
      <form
        class="acc"
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => signInEmail(syncAccount.value, password));
        }}
      >
        <p class="hint">
          Se borran para siempre tu correo, tu colección y las copias diarias guardadas en la cuenta. Lo que hay en este aparato se queda. Para confirmar, escribe tu
          clave, o usa Google si entras con Google.
        </p>
        <label>
          Clave
          <input type="password" autocomplete="current-password" required value={password} onInput={(e) => setPassword(e.currentTarget.value)} />
        </label>
        {err && (
          <p class="msg warn" role="status">
            {err}
          </p>
        )}
        <div class="row">
          <button class="btn danger" type="submit" disabled={busy}>
            {busy ? 'Borrando…' : 'Borrar mi cuenta'}
          </button>
          {GOOGLE_CLIENT_ID && (
            <button class="btn" type="button" data-sync-tap disabled={busy} onClick={() => void run(signInGoogle)}>
              Confirmar con Google y borrar
            </button>
          )}
        </div>
      </form>
    </details>
  );
}
