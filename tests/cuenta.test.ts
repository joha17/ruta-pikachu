// Sincronizar con una cuenta: dos aparatos y Firebase. Sin nada más usa un Firebase de mentira; con
// `npm run test:firebase` corre lo mismo contra el emulador oficial, con las reglas de verdad.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const EMU = process.env.FIREBASE_EMU;
const realFetch = globalThis.fetch;

interface FakeDoc {
  name: string;
  fields: unknown;
  createTime: string;
  updateTime: string;
}

/** Lo mínimo de Firebase Auth y Firestore que usa la app, con las mismas respuestas. */
class FakeFirebase {
  users = new Map<string, { uid: string; password: string }>();
  docs = new Map<string, FakeDoc>();
  n = 0;
  fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const u = new URL(String(input));
    const fail = (status: number, message: string, st = '') => Response.json({ error: { code: status, message, status: st } }, { status });
    const session = (uid: string, email: string) => ({ localId: uid, email, idToken: `id-${uid}`, refreshToken: `re-${uid}`, expiresIn: '3600' });
    const alive = (uid: string) => [...this.users.values()].some((x) => x.uid === uid);
    if (u.hostname === 'securetoken.googleapis.com') {
      const uid = (new URLSearchParams(String(init.body)).get('refresh_token') ?? '').slice(3);
      if (!alive(uid)) return fail(400, 'USER_NOT_FOUND');
      return Response.json({ id_token: `id-${uid}`, refresh_token: `re-${uid}`, expires_in: '3600' });
    }
    if (u.hostname === 'identitytoolkit.googleapis.com') {
      const b = JSON.parse(String(init.body)) as { email: string; password: string; idToken: string };
      const op = u.pathname.split(':')[1];
      const user = this.users.get(b.email);
      if (op === 'signUp') {
        if (user) return fail(400, 'EMAIL_EXISTS');
        if (b.password.length < 6) return fail(400, 'WEAK_PASSWORD : Password should be at least 6 characters');
        const uid = `u${++this.n}`;
        this.users.set(b.email, { uid, password: b.password });
        return Response.json(session(uid, b.email));
      }
      if (op === 'signInWithPassword')
        return user?.password === b.password ? Response.json(session(user!.uid, b.email)) : fail(400, 'INVALID_LOGIN_CREDENTIALS');
      if (op === 'delete') for (const [k, v] of this.users) if (`id-${v.uid}` === b.idToken) this.users.delete(k);
      return Response.json({});
    }
    if (u.hostname !== 'firestore.googleapis.com') return new Response('', { status: 404 });
    const write = u.pathname.endsWith(':commit')
      ? (JSON.parse(String(init.body)) as { writes: Array<{ update: { name: string; fields: unknown }; currentDocument: { exists?: boolean; updateTime?: string } }> }).writes[0]!
      : null;
    const path = write ? `/v1/${write.update.name}` : decodeURIComponent(u.pathname);
    const pub = /\/binders\/([^/]+)$/.exec(path)?.[1];
    if (pub) {
      const d = this.docs.get(path);
      const token = (init.headers as Record<string, string> | undefined)?.Authorization;
      if (!write && (init.method ?? 'GET') === 'GET') return d ? Response.json(d) : fail(404, 'no', 'NOT_FOUND');
      if (token !== `Bearer id-${pub}`) return fail(403, 'no', 'PERMISSION_DENIED');
      if (!write) return this.docs.delete(path), Response.json({});
      if (write.currentDocument?.exists && !d) return fail(404, 'no', 'NOT_FOUND');
      this.docs.set(path, { name: path, fields: write.update.fields, createTime: '', updateTime: '' });
      return Response.json({ writeResults: [{}] });
    }
    const uid = /\/users\/([^/]+)\/(?:files|photos)/.exec(path)![1];
    if ((init.headers as Record<string, string>).Authorization !== `Bearer id-${uid}`) return fail(403, 'no', 'PERMISSION_DENIED');
    const m = init.method ?? 'GET';
    if (/\/(files|photos)$/.test(path)) return Response.json({ documents: [...this.docs.values()].filter((d) => d.name.startsWith(path)) });
    const d = this.docs.get(path);
    if (m === 'DELETE') return this.docs.delete(path), Response.json({});
    if (m === 'GET') return d ? Response.json(d) : fail(404, 'no', 'NOT_FOUND');
    const { exists, updateTime: at } = write!.currentDocument ?? {};
    if (exists === false && d) return fail(409, 'ya', 'ALREADY_EXISTS');
    if ((exists || at) && !d) return fail(404, 'no', 'NOT_FOUND');
    if (at && d!.updateTime !== at) return fail(400, 'cambió', 'FAILED_PRECONDITION');
    const t = new Date(Date.now() + ++this.n).toISOString();
    const next = { name: path, fields: write!.update.fields, createTime: d?.createTime ?? t, updateTime: t };
    this.docs.set(path, next);
    return Response.json({ writeResults: [{ updateTime: t }], commitTime: t });
  };
}

/** Google Drive de una persona que ya lo usaba: carpeta oculta de la app y su binder público. */
const gdrive = new Map<string, { name: string; data: Blob; pub?: boolean }>();
async function driveFetch(u: URL, init: RequestInit = {}): Promise<Response> {
  const id = /\/files\/([^/?]+)/.exec(u.pathname)?.[1];
  const f = id ? gdrive.get(id) : undefined;
  if (!(init.headers as Record<string, string> | undefined)?.Authorization) return f?.pub ? new Response(f.data) : new Response('', { status: 404 });
  if (!id) return Response.json({ files: [...gdrive].filter(([, x]) => !x.pub).map(([k, x]) => ({ id: k, name: x.name, createdTime: '2026-01-01T00:00:00Z' })) });
  if (!f) return new Response('', { status: 404 });
  if (init.method === 'PATCH') f.data = new Blob([await new Response(init.body as BodyInit).arrayBuffer()]);
  return init.method === 'PATCH' ? Response.json({ id }) : new Response(f.data);
}
function googleSignIn(): void {
  const scope = 'https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/drive.file';
  (window as unknown as { google: unknown }).google = {
    accounts: {
      oauth2: {
        initTokenClient: (c: { callback: (r: unknown) => void }) => ({ requestAccessToken: () => c.callback({ access_token: 'tok', expires_in: 3600, scope }) }),
      },
    },
  };
}

/** Se corre justo antes de cada petición (para simular otro aparato a la vez, o un fallo si devuelve algo). */
let before: ((url: string, init?: RequestInit) => Promise<Response | void>) | null = null;

beforeAll(() => {
  const base = EMU ? realFetch : new FakeFirebase().fetch;
  vi.stubEnv('VITE_FIREBASE_API_KEY', 'clave');
  vi.stubEnv('VITE_FIREBASE_PROJECT', 'demo-ruta');
  vi.stubEnv('VITE_GOOGLE_API_KEY', 'clave-de-prueba');
  if (EMU) vi.stubEnv('VITE_FIREBASE_EMU', EMU);
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('fetch', async (i: string, init?: RequestInit) => {
    const forced = await before?.(String(i), init);
    if (forced) return forced;
    const u = new URL(String(i));
    return u.hostname === 'www.googleapis.com' ? driveFetch(u, init) : base(i, init);
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function device() {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.resetModules();
  const store = await import('../src/store');
  const db = await import('../src/db');
  const actions = await import('../src/actions');
  const eng = await import('../src/sync/engine');
  const fb = await import('../src/sync/firebase');
  const follow = await import('../src/follow');
  await store.boot();
  await db.db();
  const edit = async (fn: Parameters<typeof actions.act>[0]) => {
    actions.act(fn);
    await store.flush();
  };
  const own = (k: string) => edit((c) => void actions.ops.toggle(c, {}, k));
  return { store, db, actions, eng, fb, follow, edit, own, owned: () => Object.keys(store.collection.value.owned).sort() };
}

const mail = (n: string) => `${n}-${Date.now()}@ejemplo.com`;

describe('cuentas', () => {
  it('dos aparatos con la misma cuenta se juntan, con sus fotos', async () => {
    const email = mail('ana');
    const cel = await device();
    await cel.own('p:5');
    await cel.actions.savePhoto('p:5', new Blob(['foto'], { type: 'image/jpeg' }), 'scan');
    await cel.eng.connectAccount(await cel.fb.signUp(email, 'clave-larga'));
    expect(cel.eng.syncStatus.value).toBe('ok');
    expect(cel.eng.syncMsg.value).toBe('');
    expect(cel.eng.syncAccount.value).toBe(email);

    const pc = await device();
    await pc.own('p:6');
    await pc.eng.connectAccount(await pc.fb.signInEmail(email, 'clave-larga'));
    expect(pc.eng.syncStatus.value).toBe('ok');
    expect(pc.owned()).toEqual(['p:5', 'p:6']);
    expect(await (await pc.db.getPhoto('p:5'))!.blob.text()).toBe('foto');
    expect(await cel.eng.photosOnlyHere()).toBe(0);

    await pc.own('p:5'); // la quita
    await pc.eng.syncNow();
    await cel.eng.syncNow();
    expect(cel.owned()).toEqual(['p:6']);
    expect(await cel.db.photoKeys()).toEqual(['p:5']);

    // Copia diaria: una sola, y se puede abrir.
    await cel.eng.refreshCopies();
    expect(cel.eng.driveCopies.value).toHaveLength(1);
    expect(Object.keys((await cel.eng.readCopy(cel.eng.driveCopies.value[0]!.id)).collection.owned)).toEqual(['p:5']);
  });

  it('si otro aparato guarda en medio, no se pierde nada', async () => {
    const email = mail('beto');
    const a = await device();
    await a.eng.connectAccount(await a.fb.signUp(email, 'clave-larga'));
    const b = await device();
    await b.eng.connectAccount(await b.fb.signInEmail(email, 'clave-larga'));
    await a.own('p:1');
    await b.own('p:2');
    // Justo cuando A va a escribir la colección, B sincroniza primero.
    let done = false;
    before = async (url, init) => {
      if (done || !url.endsWith(':commit') || !String(init?.body).includes('coleccion.json')) return;
      done = true;
      await b.eng.syncNow();
    };
    await a.eng.syncNow();
    before = null;
    expect(done).toBe(true);
    expect(a.eng.syncStatus.value).toBe('ok');
    expect(a.owned()).toEqual(['p:1', 'p:2']);
    await b.eng.syncNow();
    expect(b.owned()).toEqual(['p:1', 'p:2']);
  });

  it('nadie lee ni escribe lo de otra persona', async () => {
    const a = await device();
    const ana = await a.fb.signUp(mail('ana2'), 'clave-larga');
    await a.eng.connectAccount(ana);
    const eva = await a.fb.signUp(mail('eva'), 'clave-larga');
    const spy = new a.fb.Cloud(ana.account.uid, eva.token.access);
    await expect(spy.all()).rejects.toThrow(/permiso/);
    await expect(spy.read('coleccion.json')).rejects.toThrow(/permiso/);
    await expect(spy.write('coleccion.json', new Blob(['x']))).rejects.toThrow(/permiso/);
    await expect(spy.remove('coleccion.json')).rejects.toThrow(/permiso/);
    await expect(spy.all('photos')).rejects.toThrow(/permiso/);
    await expect(spy.photo('a'.repeat(32))).rejects.toThrow(/permiso/);
    await expect(spy.putPhoto('a'.repeat(32), new Blob(['x']))).rejects.toThrow(/permiso/);
  });

  it.runIf(EMU)('las reglas solo aceptan los archivos de la app', async () => {
    const a = await device();
    const s = await a.fb.signUp(mail('leo'), 'clave-larga');
    const mine = new a.fb.Cloud(s.account.uid, s.token.access);
    await expect(mine.create('otra-cosa.json', new Blob(['x']))).rejects.toThrow(/permiso/);
    await expect(mine.create('precios.json', new Blob(['{}']))).resolves.toBe('precios.json');
    await expect(mine.putPhoto('no-es-huella', new Blob(['x']))).rejects.toThrow(/permiso/);
  });

  it('borrar la cuenta borra la nube, deja lo del aparato y otro aparato abierto no la vuelve a subir', async () => {
    const email = mail('caro');
    const cel = await device();
    await cel.own('p:3');
    await cel.eng.connectAccount(await cel.fb.signUp(email, 'clave-larga'));
    const pc = await device();
    const pcSession = await pc.fb.signInEmail(email, 'clave-larga');
    await pc.eng.connectAccount(pcSession);

    await expect(cel.eng.deleteAccount(await cel.fb.signUp(mail('otra'), 'clave-larga'))).rejects.toThrow(/otra cuenta/);
    await cel.eng.deleteAccount(await cel.fb.signInEmail(email, 'clave-larga'));
    expect(cel.eng.syncStatus.value).toBe('off');
    expect(cel.owned()).toEqual(['p:3']);
    await expect(cel.fb.signInEmail(email, 'clave-larga')).rejects.toThrow(/no coinciden/);

    await pc.own('p:4');
    await pc.eng.syncNow();
    expect(pc.eng.syncStatus.value).toBe('login');
    expect(pc.owned()).toEqual(['p:3', 'p:4']);
    const cloud = new pc.fb.Cloud(pcSession.account.uid, pcSession.token.access);
    if (!EMU) return expect(await cloud.all()).toEqual([]);
    expect(await cloud.all().catch(() => [])).toEqual([]);
  });

  it('salir deja el aparato en blanco, la cuenta queda intacta y al volver a entrar regresa todo', async () => {
    const email = mail('fito');
    const cel = await device();
    await cel.own('p:7');
    await cel.edit((c) => void cel.actions.ops.addBox(c, { n: 'Pikachu', num: '173/165' }));
    await cel.actions.savePhoto('p:7', new Blob(['foto'], { type: 'image/jpeg' }), 'scan');
    await cel.store.updateSettings({ theme: 'dark', started: true });
    await cel.eng.connectAccount(await cel.fb.signUp(email, 'clave-larga'));
    const pc = await device();
    await pc.eng.connectAccount(await pc.fb.signInEmail(email, 'clave-larga'));

    // PC sale. `device()` cambió la base de datos global: la de PC es la última.
    await pc.eng.leave();
    expect(pc.store.isEmpty.value).toBe(true);
    await pc.store.boot();
    await pc.eng.initSync();
    expect(pc.eng.syncStatus.value).toBe('off');
    expect(pc.owned()).toEqual([]);

    // El celular no pierde nada, y PC lo recupera al entrar.
    await cel.eng.syncNow();
    expect(cel.owned()).toEqual(['p:7']);
    await pc.eng.connectAccount(await pc.fb.signInEmail(email, 'clave-larga'));
    expect(pc.owned()).toEqual(['p:7']);
    expect(pc.store.collection.value.box).toHaveLength(1);

    await cel.eng.leave();
    expect(await cel.db.loadCollection()).toBeUndefined();
    expect(await cel.db.loadSync()).toBeUndefined();
    expect(await cel.db.photoKeys()).toEqual([]);
    expect(await cel.db.loadSettings()).toEqual({ theme: 'dark' });
  });

  it('con una cuenta abierta no deja entrar con otra (mezclaría las cartas)', async () => {
    const a = await device();
    await a.eng.connectAccount(await a.fb.signUp(mail('gabi'), 'clave-larga'));
    const other = await a.fb.signUp(mail('hugo'), 'clave-larga');
    await expect(a.eng.connectAccount(other)).rejects.toThrow(/primero sal/);
  });

  it('pasar de Drive a una cuenta con una copia vieja: gana lo más reciente y lo borrado no vuelve', async () => {
    const email = mail('ines');
    const viejo = await device();
    await viejo.eng.connectAccount(await viejo.fb.signUp(email, 'clave-larga'));
    await viejo.own('p:1');
    await viejo.own('p:2');
    await viejo.eng.syncNow();

    // Otro aparato usa Drive (sesión vencida) y ahí se quitó p:1 después.
    const d = await device();
    await d.own('p:1');
    await d.actions.savePhoto('p:3', new Blob(['foto'], { type: 'image/jpeg' }), 'scan');
    const merge = await import('../src/sync/merge');
    const col = d.store.collection.value;
    await d.db.saveSync({ on: true, tag: 'drv', doc: merge.baseline(merge.explode(col), merge.seqsOf(col)), pending: {} });
    await d.eng.initSync();
    expect(d.eng.syncDest.value).toBe('drive');
    await d.own('p:1');
    await d.own('p:3');

    await d.eng.connectAccount(await d.fb.signInEmail(email, 'clave-larga'));
    expect(d.eng.syncDest.value).toBe('cuenta');
    expect(d.eng.syncStatus.value).toBe('ok');
    expect(d.owned()).toEqual(['p:2', 'p:3']);
    expect(await d.db.photoKeys()).toEqual(['p:3']);
    await viejo.eng.syncNow();
    expect(viejo.owned()).toEqual(['p:2', 'p:3']);
    expect(await viejo.db.photoKeys()).toEqual(['p:3']);
  });

  it('una foto que otro aparato sube después llega aunque ya se haya mirado la lista del día, y borrarla la borra en todos', async () => {
    const email = mail('kike');
    const a = await device();
    await a.eng.connectAccount(await a.fb.signUp(email, 'clave-larga'));
    const b = await device();
    await b.eng.connectAccount(await b.fb.signInEmail(email, 'clave-larga'));
    await a.actions.savePhoto('p:9', new Blob(['nueva'], { type: 'image/jpeg' }));
    expect(await a.eng.photosOnlyHere()).toBe(1);
    // Si la foto no se puede subir, la colección se sincroniza igual y la foto queda para después.
    before = async (url, init) => {
      if (url.endsWith(':commit') && String(init?.body).includes('/photos/')) return new Response('', { status: 429 });
    };
    await a.own('p:9');
    await a.eng.syncNow();
    before = null;
    expect(a.eng.syncStatus.value).toBe('ok');
    expect(a.eng.syncMsg.value).toMatch(/1 foto no se pudo subir/);
    await b.eng.syncNow();
    expect(b.owned()).toEqual(['p:9']);
    expect(b.eng.syncMsg.value).toMatch(/Falta 1 foto/);
    await a.eng.syncNow();
    expect(await a.eng.photosOnlyHere()).toBe(0);
    await b.eng.syncNow();
    expect(await (await b.db.getPhoto('p:9'))!.blob.text()).toBe('nueva');
    await b.actions.removePhoto('p:9');
    await b.eng.syncNow();
    await a.eng.syncNow();
    expect(await a.db.photoKeys()).toEqual([]);
  });

  it('con la cuenta abierta se trae lo de Google Drive, y el enlace viejo del binder sigue abriendo', async () => {
    googleSignIn();
    const src = await device();
    await src.own('p:11');
    const merge = await import('../src/sync/merge');
    const h = await src.eng.hashBlob(new Blob(['de drive']));
    const old = 'pubAbCdEfGhIjKlMnOpQrStUvWxYz';
    const col = { ...src.store.collection.value, pub: old };
    const doc = merge.baseline(merge.explode(col, { 'p:11': { h, type: 'image/jpeg', from: 'scan', added: '2026-01-01' } }), merge.seqsOf(col));
    gdrive.set('d1', { name: 'coleccion.json', data: new Blob([JSON.stringify(doc)]) });
    gdrive.set('d2', { name: `foto-${h}`, data: new Blob(['de drive']) });
    gdrive.set(old, { name: 'ruta-pikachu-binder-publico.json', data: new Blob(['{}']), pub: true });

    const a = await device();
    await a.own('p:12');
    const s = await a.fb.signUp(mail('lola'), 'clave-larga');
    await a.eng.connectAccount(s);
    await a.eng.importDrive();
    expect(a.owned()).toEqual(['p:11', 'p:12']);
    expect(await (await a.db.getPhoto('p:11'))!.blob.text()).toBe('de drive');
    expect(await a.eng.photosOnlyHere()).toBe(0);
    expect(a.store.collection.value.pub).toBe(old);

    await a.eng.startPublishing();
    expect(a.eng.pubMsg.value).toBe('');
    expect(await gdrive.get(old)!.data.text()).toBe(JSON.stringify({ mv: `cuenta-${s.account.uid}` }));
    const amigo = await device();
    await amigo.follow.loadFollow(old);
    expect(amigo.follow.followViews.value[old]).toMatchObject({ st: 'ok', b: { own: 2 } });

    // Volver a traerlo no cambia el binder que ya está en la cuenta.
    await a.eng.importDrive();
    expect(a.store.collection.value.pub).toBe(`cuenta-${s.account.uid}`);
  });

  it('publicar el binder con la cuenta: otro lo sigue sin cuenta, se pone al día y se deja de publicar', async () => {
    const email = mail('juli');
    const cel = await device();
    await cel.edit((c) => void (c.profile = { name: 'Juli', avatar: 25, about: 'Hola' }));
    await cel.own('p:5');
    const s = await cel.fb.signUp(email, 'clave-larga');
    await cel.eng.connectAccount(s);
    const id = await cel.eng.startPublishing();
    expect(id).toBe(`cuenta-${s.account.uid}`);
    await cel.store.flush();
    await cel.eng.syncNow();

    // El segundo aparato de la misma persona también lo pone al día.
    const pc = await device();
    await pc.eng.connectAccount(await pc.fb.signInEmail(email, 'clave-larga'));
    expect(pc.store.collection.value.pub).toBe(id);
    await pc.own('p:6');
    await pc.eng.syncNow();
    expect(pc.eng.pubMsg.value).toBe('');

    const amigo = await device();
    await amigo.follow.loadFollow(id);
    const v = amigo.follow.followViews.value[id];
    expect(v).toMatchObject({ st: 'ok', b: { own: 2, who: { n: 'Juli', a: 25 } }, prof: { ab: 'Hola' } });
    amigo.follow.follow(id, { n: 'Juli', a: 25 });
    expect(amigo.follow.isFollowing(id)).toBe(true);

    // Nadie más lo puede cambiar ni borrar.
    const eva = await amigo.fb.signUp(mail('eva2'), 'clave-larga');
    const spy = new amigo.fb.Cloud(s.account.uid, eva.token.access);
    await expect(spy.putBinder('{}', true)).rejects.toThrow(/permiso/);
    await expect(spy.removeBinder()).rejects.toThrow(/permiso/);

    // Sin conexión no se puede dejar de publicar: el botón sigue ahí.
    before = async () => {
      throw new TypeError('Failed to fetch');
    };
    await expect(cel.eng.stopPublishing()).rejects.toThrow(/No se pudo dejar de publicar/);
    before = null;
    expect(cel.store.collection.value.pub).toBe(id);

    await cel.eng.stopPublishing();
    expect(cel.store.collection.value.pub).toBeUndefined();
    await pc.own('p:7');
    await pc.eng.syncNow();
    expect(pc.store.collection.value.pub).toBeUndefined();
    await amigo.follow.loadFollow(id, true);
    expect(amigo.follow.followViews.value[id]).toMatchObject({ st: 'err', msg: expect.stringMatching(/ya no está publicado/) });

    // Publicar otra vez da el mismo enlace; al borrar la cuenta desaparece.
    expect(await cel.eng.startPublishing()).toBe(id);
    await expect(cel.fb.readBinder(s.account.uid)).resolves.toContain('Juli');
    await cel.eng.deleteAccount(await cel.fb.signInEmail(email, 'clave-larga'));
    expect(cel.store.collection.value.pub).toBeUndefined();
    await expect(cel.fb.readBinder(s.account.uid)).rejects.toThrow(/ya no está publicado/);
  });

  it('errores de siempre, en español', async () => {
    const email = mail('dani');
    const a = await device();
    await a.fb.signUp(email, 'clave-larga');
    await expect(a.fb.signUp(email, 'clave-larga')).rejects.toThrow(/Ya hay una cuenta/);
    await expect(a.fb.signInEmail(email, 'mala-clave')).rejects.toThrow(/no coinciden/);
    await expect(a.fb.signUp(mail('corta'), 'abc')).rejects.toThrow(/muy corta/);
    await a.fb.resetPassword(email);
    await a.fb.resetPassword(mail('nadie'));
  });
});
