import { beforeEach, describe, expect, it, vi } from 'vitest';

// Función simple y no vi.fn(): Vitest marca como fallo un mock que rechaza aunque la app lo atrape.
let calls: unknown[] = [];
let reply: () => Promise<unknown>;
const authorize = (o: unknown) => (calls.push(o), reply());
const fail = async (code: string) => {
  throw Object.assign(new Error('x'), { code });
};
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true }, registerPlugin: () => ({ authorize: (o: unknown) => authorize(o), write: async () => ({ uri: 'file:///x' }) }) }));
let share: () => Promise<unknown>;
vi.mock('@capacitor/share', () => ({ Share: { share: () => share() } }));

const { signIn, SCOPE, SCOPE_FILE, DRIVE_API_KEY } = await import('../src/sync/drive');

const { signInGoogle } = await import('../src/sync/firebase');

describe('Google en la app Android', () => {
  beforeEach(() => void (calls = []));

  it('usa el permiso de Android y guarda cuánto dura', async () => {
    reply = async () => ({ access: 'tok', expiresIn: 3600, scopes: [SCOPE] });
    const t = await signIn(false, true);
    expect(calls).toEqual([{ scopes: [SCOPE], silent: true }]);
    expect(t.access).toBe('tok');
    expect(t.exp).toBeGreaterThan(Date.now() + 3400_000);
    expect(t.exp).toBeLessThan(Date.now() + 3600_000);
  });

  it('sin internet no pide iniciar sesión otra vez', async () => {
    reply = () => fail('OFFLINE');
    expect(await signIn(false, true).catch((e: unknown) => e)).toMatchObject({ auth: false, offline: true });
  });

  it('si Google tiene que preguntar algo, pide reconectar', async () => {
    reply = () => fail('CONSENT');
    expect(await signIn(false, true).catch((e: unknown) => e)).toMatchObject({ auth: true });
  });

  it('explica si la app no está registrada en Google', async () => {
    reply = () => fail('UNREGISTERED');
    await expect(signIn(true)).rejects.toThrow(/huella SHA-1/);
  });

  it('avisa si falta un permiso', async () => {
    reply = async () => ({ access: 'tok', expiresIn: 3600, scopes: [SCOPE] });
    await expect(signIn(false, false, [SCOPE_FILE])).rejects.toThrow(/Falta marcar/);
  });

  it('«Entrar con Google» de las cuentas también usa el permiso de Android', async () => {
    reply = async () => ({ access: 'tok', expiresIn: 3600, scopes: ['openid', 'https://www.googleapis.com/auth/userinfo.email'] });
    let body = '';
    vi.stubGlobal('fetch', async (_u: string, o: RequestInit) => ((body = String(o.body)), Response.json({ idToken: 'id', refreshToken: 'r', localId: 'u1', email: 'a@b.c' })));
    const s = await signInGoogle();
    vi.unstubAllGlobals();
    expect(calls).toEqual([{ scopes: ['openid', 'email'], silent: false }]);
    expect(body).toContain('access_token=tok');
    expect(s.account.uid).toBe('u1');
  });

  it('no usa la clave de la web para leer binders', () => expect(DRIVE_API_KEY).toBe(''));
});

describe('guardar un respaldo en la app Android', () => {
  it('cancelar el menú «Compartir» no cuenta como guardado', async () => {
    const { download } = await import('../src/backup');
    const f = new File(['{}'], 'r.json');
    share = async () => ({});
    expect(await download(f)).toBe(true);
    share = async () => {
      throw new Error('Share canceled');
    };
    expect(await download(f)).toBe(false);
  });
});
