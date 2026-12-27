// Cuentas con Firebase: inicio de sesión y guardado de la colección, por REST (sin el SDK, que
// pesa mucho para lo poco que se usa).
//
// En Firestore cada persona tiene users/{uid}/files/{nombre}, con los mismos nombres que en Drive
// (coleccion.json, precios.json, copia-AAAA-MM-DD.json). El contenido va comprimido (gzip).
// Las reglas (firestore.rules) solo dejan entrar a cada quien a lo suyo.
// Las fotos propias van en users/{uid}/photos/{huella}, reducidas: el plan gratis da 1 GB entre todos.
// El binder público va en binders/{uid}: cualquiera con el enlace lo lee, solo su dueño lo cambia.

import type { CloudPhotos } from '../db';
import { shrink } from '../image';
import { FIREBASE_IN_CODE } from './config';
import { isNative } from '../native';
import { COPY_PREFIX } from '../model/copies';
import { today } from '../model/keys';
import { DOC_NAME, DriveError, GOOGLE_CLIENT_ID, loadGis, nativeToken, PHOTO_PREFIX, type DriveFile, type Token } from './drive';
import { PRICES_NAME } from './prices';

const env = import.meta.env as Record<string, string | undefined> | undefined;
const API_KEY = (env?.VITE_FIREBASE_API_KEY || FIREBASE_IN_CODE.apiKey).trim();
const PROJECT = (env?.VITE_FIREBASE_PROJECT || FIREBASE_IN_CODE.projectId).trim();
/** Solo para pruebas: «127.0.0.1» usa el emulador de Firebase. */
const EMU = env?.VITE_FIREBASE_EMU;

/** Sin la configuración de Firebase, las cuentas no se muestran. */
export const accountsReady = !!API_KEY && !!PROJECT;

const AUTH = EMU ? `http://${EMU}:9099/identitytoolkit.googleapis.com/v1` : 'https://identitytoolkit.googleapis.com/v1';
const TOKEN = EMU ? `http://${EMU}:9099/securetoken.googleapis.com/v1/token` : 'https://securetoken.googleapis.com/v1/token';
const ROOT = `projects/${PROJECT}/databases/(default)/documents`;
const DOCS = `${EMU ? `http://${EMU}:8080` : 'https://firestore.googleapis.com'}/v1/${ROOT}`;

/** Sesión guardada en el aparato. Nunca entra en un respaldo. */
export interface Account {
  uid: string;
  email: string;
  /** Con esto se renueva la sesión sola, sin tocar nada. Vacío = hay que volver a entrar. */
  refresh: string;
}

export interface Session {
  account: Account;
  token: Token;
}

/** Otro aparato guardó entre que leímos y escribimos: hay que combinar otra vez. */
export class ConflictError extends DriveError {
  constructor() {
    super('Otro aparato guardó al mismo tiempo. Se reintenta.');
  }
}

// ---- Sesión ----

const MSG: Record<string, string> = {
  EMAIL_EXISTS: 'Ya hay una cuenta con ese correo. Toca «Ya tengo cuenta» para entrar.',
  INVALID_LOGIN_CREDENTIALS: 'El correo o la clave no coinciden.',
  EMAIL_NOT_FOUND: 'El correo o la clave no coinciden.',
  INVALID_PASSWORD: 'El correo o la clave no coinciden.',
  INVALID_EMAIL: 'Ese correo no parece válido.',
  MISSING_EMAIL: 'Escribe tu correo.',
  MISSING_PASSWORD: 'Escribe tu clave.',
  WEAK_PASSWORD: 'La clave es muy corta: usa al menos 8 caracteres.',
  PASSWORD_DOES_NOT_MEET_REQUIREMENTS: 'Esa clave es muy fácil: prueba con una más larga.',
  USER_DISABLED: 'Esta cuenta está desactivada.',
  TOO_MANY_ATTEMPTS_TRY_LATER: 'Demasiados intentos seguidos. Espera unos minutos.',
  OPERATION_NOT_ALLOWED: 'Esta forma de entrar no está activada.',
  FEDERATED_USER_ID_ALREADY_LINKED: 'Esa cuenta de Google ya está unida a otra cuenta.',
};
const EXPIRED = ['TOKEN_EXPIRED', 'USER_NOT_FOUND', 'USER_DISABLED', 'INVALID_REFRESH_TOKEN', 'INVALID_ID_TOKEN', 'CREDENTIAL_TOO_OLD_LOGIN_AGAIN'];

async function send(url: string, init: RequestInit): Promise<Response> {
  try {
    // La página no manda «Referer»; la clave está limitada al dominio de la app y necesita el origen.
    return await fetch(url, { ...init, referrerPolicy: 'origin', cache: 'no-store' });
  } catch {
    throw new DriveError('Sin conexión.', false, true);
  }
}

async function auth<T>(url: string, body: Record<string, unknown> | URLSearchParams): Promise<T> {
  const form = body instanceof URLSearchParams;
  const r = await send(`${url}?key=${encodeURIComponent(API_KEY)}`, {
    method: 'POST',
    headers: { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' },
    body: form ? body.toString() : JSON.stringify(body),
  });
  const j = (await r.json().catch(() => ({}))) as { error?: { message?: string } };
  if (r.ok) return j as T;
  // «WEAK_PASSWORD : Password should be…» → «WEAK_PASSWORD»
  const code = /^[A-Z_]+/.exec(j.error?.message ?? '')?.[0] ?? '';
  if (EXPIRED.includes(code)) throw new DriveError(MSG[code] ?? 'La sesión de tu cuenta terminó. Vuelve a entrar.', true);
  if (MSG[code]) throw new DriveError(MSG[code]!);
  throw new DriveError(r.status === 429 || r.status >= 500 ? 'El servicio de cuentas está ocupado. Prueba en un rato.' : `No se pudo entrar a la cuenta (${code || r.status}).`);
}

const expOf = (secs: string | undefined) => Date.now() + Math.max(60, (Number(secs) || 3600) - 120) * 1000;

interface AuthReply {
  idToken?: string;
  refreshToken?: string;
  localId?: string;
  email?: string;
  expiresIn?: string;
}
function sessionOf(r: AuthReply): Session {
  if (!r.idToken || !r.refreshToken || !r.localId)
    throw new DriveError('Ya hay una cuenta con ese correo. Entra con tu correo y tu clave.');
  return { account: { uid: r.localId, email: r.email ?? '', refresh: r.refreshToken }, token: { access: r.idToken, exp: expOf(r.expiresIn) } };
}

export async function signUp(email: string, password: string): Promise<Session> {
  const s = sessionOf(await auth<AuthReply>(`${AUTH}/accounts:signUp`, { email, password, returnSecureToken: true }));
  // Correo de confirmación: si no sale, la cuenta sirve igual.
  await auth(`${AUTH}/accounts:sendOobCode`, { requestType: 'VERIFY_EMAIL', idToken: s.token.access }).catch(() => undefined);
  return s;
}

export async function signInEmail(email: string, password: string): Promise<Session> {
  return sessionOf(await auth<AuthReply>(`${AUTH}/accounts:signInWithPassword`, { email, password, returnSecureToken: true }));
}

/** Entrar con Google. Solo pide saber quién eres (correo), nada de Drive. Llamar desde un toque. */
export async function signInGoogle(): Promise<Session> {
  if (isNative) return sessionWithGoogle((await nativeToken(['openid', 'email'], false)).access);
  const gis = await loadGis();
  const access = await new Promise<string>((ok, fail) => {
    gis.accounts.oauth2
      .initTokenClient({
        client_id: GOOGLE_CLIENT_ID,
        scope: 'openid email',
        include_granted_scopes: false,
        callback: (r) => (r.access_token ? ok(r.access_token) : fail(new DriveError('Google no dio permiso.'))),
        error_callback: (e) =>
          fail(
            new DriveError(
              e.type === 'popup_closed'
                ? 'Cerraste la ventana de Google antes de terminar.'
                : e.type === 'popup_failed_to_open'
                  ? 'El navegador bloqueó la ventana de Google. Toca el botón otra vez.'
                  : 'No se pudo iniciar sesión con Google.',
            ),
          ),
      })
      .requestAccessToken({ prompt: 'select_account' });
  });
  return sessionWithGoogle(access);
}

/** Cambia un permiso de Google por una sesión de la cuenta. */
export async function sessionWithGoogle(access: string): Promise<Session> {
  return sessionOf(
    await auth<AuthReply>(`${AUTH}/accounts:signInWithIdp`, {
      postBody: new URLSearchParams({ access_token: access, providerId: 'google.com' }).toString(),
      requestUri: globalThis.location?.origin ?? 'http://localhost',
      returnSecureToken: true,
    }),
  );
}

/** Manda el correo para cambiar la clave. No dice si la cuenta existe. */
export async function resetPassword(email: string): Promise<void> {
  try {
    await auth(`${AUTH}/accounts:sendOobCode`, { requestType: 'PASSWORD_RESET', email });
  } catch (e) {
    if (!(e instanceof DriveError && e.message === MSG.EMAIL_NOT_FOUND)) throw e;
  }
}

/** Renueva la sesión sin mostrar nada. Si falla con `auth`, hay que volver a entrar. */
export async function renew(a: Account): Promise<Session> {
  const r = await auth<{ id_token: string; refresh_token: string; expires_in: string }>(
    TOKEN,
    new URLSearchParams({ grant_type: 'refresh_token', refresh_token: a.refresh }),
  );
  return { account: { ...a, refresh: r.refresh_token }, token: { access: r.id_token, exp: expOf(r.expires_in) } };
}

/** Borra todo lo guardado en la nube y después la cuenta. La sesión debe ser recién iniciada. */
export async function deleteAccount(s: Session): Promise<void> {
  const cloud = new Cloud(s.account.uid, s.token.access);
  await cloud.removeBinder();
  for (const f of [...(await cloud.all()), ...(await cloud.all('photos'))]) await cloud.remove(f.id);
  await auth(`${AUTH}/accounts:delete`, { idToken: s.token.access });
  copiesSeen.delete(s.account.uid);
}

// ---- Guardado ----

/** Tope de un documento de Firestore: 1 MiB, contando nombres y campos. */
const MAX_BYTES = 1_000_000;

/** Tope del binder público (igual que en firestore.rules). Va sin comprimir: lo puede escribir cualquiera. */
const MAX_BINDER = 900_000;

async function pipe(b: Blob, t: CompressionStream | DecompressionStream): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await new Response(b.stream().pipeThrough(t)).arrayBuffer());
}
function toB64(u: Uint8Array): string {
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

interface FsDoc {
  name: string;
  createTime?: string;
  updateTime?: string;
  fields?: { z?: { bytesValue?: string } };
}

/**
 * Copias diarias que hay en la nube, por persona. Se piden una vez al día y no en cada
 * sincronización, para no gastar lecturas (el plan gratis da 50.000 al día entre todos).
 */
const copiesSeen = new Map<string, { day: string; files: DriveFile[] }>();

/** Tamaño de las fotos en la nube: se ve bien en pantalla completa y pesa unos 200 KB. */
const PHOTO_PX = 1200;
const PHOTO_QUALITY = 0.82;
const PHOTO_SMALL = 300_000;

/** Los mismos métodos que `Drive`, sobre Firestore. El id de un archivo es su nombre. */
export class Cloud {
  private seen = new Map<string, FsDoc>();
  private base: string;

  constructor(
    private uid: string,
    private token: string,
    /** Lo que se sabe de las fotos subidas. Se mira la lista completa una vez al día (cada foto listada es una lectura). */
    private photos: CloudPhotos = { day: '', at: {} },
  ) {
    this.base = `${DOCS}/users/${encodeURIComponent(uid)}/files`;
  }

  /** Devuelve null si el documento no existe. */
  private async call(url: string, init: RequestInit = {}): Promise<Response | null> {
    const r = await send(url, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.token}` } });
    if (r.ok) return r;
    const t = await r.text().catch(() => '');
    if (r.status === 401) throw new DriveError('La sesión de tu cuenta terminó. Vuelve a entrar.', true);
    if (r.status === 409 || /FAILED_PRECONDITION/.test(t)) throw new ConflictError();
    if (r.status === 404) return null;
    if (r.status === 403) throw new DriveError('La base de datos no dio permiso para guardar en tu cuenta.');
    if (r.status === 429) throw new DriveError('Se llegó al límite gratis de hoy. Tus cambios quedan en este aparato y se suben después.');
    if (r.status >= 500) throw new DriveError('La base de datos está ocupada. Se reintenta más tarde.');
    throw new DriveError(`La base de datos respondió con un error (${r.status}).`);
  }

  private async get(name: string): Promise<FsDoc | null> {
    const r = await this.call(`${this.base}/${encodeURIComponent(name)}`);
    const d = r ? ((await r.json()) as FsDoc) : null;
    if (d) this.seen.set(name, d);
    return d;
  }

  /** Dirección de un archivo: las fotos («foto-<huella>») van en su propia lista. */
  private url(id: string): string {
    return id.startsWith(PHOTO_PREFIX) ? `${DOCS}/users/${encodeURIComponent(this.uid)}/photos/${id.slice(PHOTO_PREFIX.length)}` : `${this.base}/${encodeURIComponent(id)}`;
  }

  /** Todo lo guardado (o todas las fotos), sin el contenido. */
  async all(kind: 'files' | 'photos' = 'files'): Promise<DriveFile[]> {
    const base = kind === 'files' ? this.base : `${DOCS}/users/${encodeURIComponent(this.uid)}/photos`;
    const out: DriveFile[] = [];
    let page = '';
    do {
      const q = new URLSearchParams({ pageSize: '100', 'mask.fieldPaths': 'v' });
      if (page) q.set('pageToken', page);
      const r = await this.call(`${base}?${q}`);
      const j = (r ? await r.json() : {}) as { documents?: FsDoc[]; nextPageToken?: string };
      for (const d of j.documents ?? []) {
        const name = (kind === 'photos' ? PHOTO_PREFIX : '') + d.name.slice(d.name.lastIndexOf('/') + 1);
        out.push({ id: name, name, createdTime: d.createTime });
      }
      page = j.nextPageToken ?? '';
    } while (page);
    return out;
  }

  async list(): Promise<DriveFile[]> {
    let c = copiesSeen.get(this.uid);
    if (c?.day !== today()) {
      c = { day: today(), files: (await this.all()).filter((f) => f.name.startsWith(COPY_PREFIX)) };
      copiesSeen.set(this.uid, c);
    }
    if (this.photos.day !== today()) {
      this.photos.at = Object.fromEntries((await this.all('photos')).map((f) => [f.name.slice(PHOTO_PREFIX.length), f.createdTime ?? '']));
      this.photos.day = today();
    }
    const photos = Object.entries(this.photos.at).map(([h, createdTime]) => ({ id: PHOTO_PREFIX + h, name: PHOTO_PREFIX + h, createdTime }));
    const main = await Promise.all([DOC_NAME, PRICES_NAME].map(async (name) => ({ name, d: await this.get(name) })));
    return [...main.filter((x) => x.d).map(({ name, d }) => ({ id: name, name, createdTime: d!.createTime })), ...c.files, ...photos];
  }

  async read(id: string): Promise<Blob> {
    const d = this.seen.get(id) ?? (await this.get(id));
    const z = d?.fields?.z?.bytesValue;
    if (!z) throw new DriveError('No se encontró esa copia en tu cuenta.');
    return new Blob([await pipe(new Blob([fromB64(z)]), new DecompressionStream('gzip'))]);
  }

  /** Guarda solo si nadie más lo hizo desde que se leyó. */
  private async put(name: string, body: Blob, currentDocument: { exists: boolean } | { updateTime: string }): Promise<void> {
    const z = await pipe(body, new CompressionStream('gzip'));
    if (z.length > MAX_BYTES) throw new DriveError('Tu colección es demasiado grande para guardarla en la cuenta. Sigue completa en este aparato; haz un respaldo.');
    const fields = { v: { integerValue: '1' }, z: { bytesValue: toB64(z) } };
    const path = `${ROOT}/users/${this.uid}/files/${name}`;
    const r = await this.call(`${DOCS}:commit`, { method: 'POST', body: JSON.stringify({ writes: [{ update: { name: path, fields }, currentDocument }] }) });
    if (!r) throw new ConflictError(); // se borró mientras tanto
    const j = (await r.json()) as { writeResults?: Array<{ updateTime?: string }>; commitTime?: string };
    this.seen.set(name, { name: path, fields, updateTime: j.writeResults?.[0]?.updateTime ?? j.commitTime });
  }

  async create(name: string, body: Blob): Promise<string> {
    const c = copiesSeen.get(this.uid);
    try {
      await this.put(name, body, { exists: false });
    } catch (e) {
      // Otro aparato ya hizo la copia de hoy: la próxima vez se vuelve a mirar qué hay.
      if (e instanceof ConflictError) copiesSeen.delete(this.uid);
      throw e;
    }
    if (c && name.startsWith(COPY_PREFIX)) c.files.push({ id: name, name });
    return name;
  }

  async write(id: string, body: Blob): Promise<void> {
    const t = this.seen.get(id)?.updateTime;
    await this.put(id, body, t ? { updateTime: t } : { exists: true });
  }

  // ---- Fotos propias ----

  /** Baja una foto. Devuelve null si no está (la lista puede ser de hace unas horas). */
  async photo(hash: string): Promise<Blob | null> {
    const r = await this.call(this.url(PHOTO_PREFIX + hash));
    const d = r ? ((await r.json()) as FsDoc) : null;
    const z = d?.fields?.z?.bytesValue;
    if (!z) {
      delete this.photos.at[hash];
      return null;
    }
    this.photos.at[hash] ??= d!.createTime ?? new Date().toISOString();
    return new Blob([fromB64(z)]);
  }

  /** Sube una foto, reducida. Devuelve false si no cabe. */
  async putPhoto(hash: string, blob: Blob): Promise<boolean> {
    const small = await shrink(blob, PHOTO_PX, PHOTO_QUALITY, PHOTO_SMALL);
    if (small.size > MAX_BYTES) return false;
    const fields = { v: { integerValue: '1' }, z: { bytesValue: toB64(new Uint8Array(await small.arrayBuffer())) } };
    await this.call(`${DOCS}:commit`, { method: 'POST', body: JSON.stringify({ writes: [{ update: { name: `${ROOT}/users/${this.uid}/photos/${hash}`, fields } }] }) });
    this.photos.at[hash] = new Date().toISOString();
    return true;
  }

  // ---- Binder público ----

  /** Publica el binder, o lo pone al día. Al poner al día, devuelve false si ya no estaba publicado. */
  async putBinder(json: string, first: boolean): Promise<boolean> {
    if (new Blob([json]).size > MAX_BINDER) throw new DriveError('Tu binder es demasiado grande para publicarlo con la cuenta.');
    const write = {
      update: { name: `${ROOT}/binders/${this.uid}`, fields: { v: { integerValue: '1' }, j: { stringValue: json } } },
      ...(first ? {} : { currentDocument: { exists: true } }),
    };
    return !!(await this.call(`${DOCS}:commit`, { method: 'POST', body: JSON.stringify({ writes: [write] }) }));
  }

  async removeBinder(): Promise<void> {
    await this.call(`${DOCS}/binders/${encodeURIComponent(this.uid)}`, { method: 'DELETE' });
  }

  async remove(id: string): Promise<void> {
    await this.call(this.url(id), { method: 'DELETE' });
    this.seen.delete(id);
    if (id.startsWith(PHOTO_PREFIX)) delete this.photos.at[id.slice(PHOTO_PREFIX.length)];
    const c = copiesSeen.get(this.uid);
    if (c) c.files = c.files.filter((f) => f.id !== id);
  }
}

/** Lee el binder que alguien publicó con su cuenta, sin iniciar sesión. */
export async function readBinder(uid: string): Promise<string> {
  if (!accountsReady) throw new DriveError('Esta versión de la app no puede abrir binders publicados con una cuenta.');
  const r = await send(`${DOCS}/binders/${encodeURIComponent(uid)}?key=${encodeURIComponent(API_KEY)}`, {});
  if (r.status === 404) throw new DriveError('Este binder ya no está publicado (o el enlace está incompleto).');
  if (r.status === 429 || r.status >= 500) throw new DriveError('El servicio está ocupado. Prueba en un rato.');
  if (!r.ok) throw new DriveError(`No se pudo abrir este binder (${r.status}).`);
  const d = (await r.json()) as { fields?: { j?: { stringValue?: string } } };
  return d.fields?.j?.stringValue ?? '';
}
