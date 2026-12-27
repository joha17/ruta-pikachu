import { beforeEach, describe, expect, it, vi } from 'vitest';

const authorize = vi.fn();
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true }, registerPlugin: () => ({ authorize }) }));

const { signIn, SCOPE, SCOPE_FILE, DRIVE_API_KEY } = await import('../src/sync/drive');

describe('Google en la app Android', () => {
  beforeEach(() => authorize.mockReset());

  it('usa el permiso de Android y guarda cuánto dura', async () => {
    authorize.mockResolvedValue({ access: 'tok', expiresIn: 3600, scopes: [SCOPE] });
    const t = await signIn(false, true);
    expect(authorize).toHaveBeenCalledWith({ scopes: [SCOPE], silent: true });
    expect(t.access).toBe('tok');
    expect(t.exp).toBeGreaterThan(Date.now() + 3400_000);
    expect(t.exp).toBeLessThan(Date.now() + 3600_000);
  });

  it('sin internet no pide iniciar sesión otra vez', async () => {
    authorize.mockRejectedValue({ code: 'OFFLINE' });
    await expect(signIn(false, true)).rejects.toMatchObject({ auth: false, offline: true });
  });

  it('si Google tiene que preguntar algo, pide reconectar', async () => {
    authorize.mockRejectedValue({ code: 'CONSENT' });
    await expect(signIn(false, true)).rejects.toMatchObject({ auth: true });
  });

  it('avisa si falta un permiso', async () => {
    authorize.mockResolvedValue({ access: 'tok', expiresIn: 3600, scopes: [SCOPE] });
    await expect(signIn(false, false, [SCOPE_FILE])).rejects.toThrow(/Falta marcar/);
  });

  it('no usa la clave de la web para leer binders', () => expect(DRIVE_API_KEY).toBe(''));
});
