// La misma app dentro de la app Android (Capacitor). En la web nada de esto se usa.
// Lo que el navegador hace solo y un WebView no: iniciar sesión en Google, compartir y descargar.

import { Capacitor, registerPlugin } from '@capacitor/core';

export const isNative: boolean = Capacitor.isNativePlatform();

/** Dirección pública de la app: para los enlaces que se comparten y el historial de precios. */
export const WEB_URL = 'https://joha17.github.io/ruta-pikachu/';

export interface GoogleAuthPlugin {
  /** Permiso de Google. Con `silent` nunca muestra una pantalla: falla si hay que preguntar algo. */
  authorize(o: { scopes: string[]; silent: boolean }): Promise<{ access: string; expiresIn: number; scopes: string[] }>;
}
/** android/app/src/main/java/io/github/joha17/rutapikachu/GoogleAuthPlugin.java */
export const GoogleAuth = registerPlugin<GoogleAuthPlugin>('GoogleAuth');

/** android/app/src/main/java/io/github/joha17/rutapikachu/CacheFilePlugin.java */
const CacheFile = registerPlugin<{ write(o: { name: string; data: string; append: boolean }): Promise<{ uri: string }> }>('CacheFile');

/** Tamaño de cada trozo al pasar un archivo a Android (múltiplo de 3: el base64 se puede pegar). */
const CHUNK = 3 * 256 * 1024;

async function b64(b: Blob): Promise<string> {
  const u = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Escribe el archivo en la caché de la app, por trozos (un respaldo con fotos puede ser grande). */
async function toCache(file: File): Promise<string> {
  const name = file.name.replace(/[\\/]/g, '-');
  let { uri } = await CacheFile.write({ name, data: await b64(file.slice(0, CHUNK)), append: false });
  for (let i = CHUNK; i < file.size; i += CHUNK) ({ uri } = await CacheFile.write({ name, data: await b64(file.slice(i, i + CHUNK)), append: true }));
  return uri;
}

/** Menú «Compartir» de Android. Cancelarlo lanza AbortError, igual que navigator.share. */
export async function nativeShare(d: ShareData): Promise<void> {
  const { Share } = await import('@capacitor/share');
  const files = await Promise.all((d.files ?? []).map(toCache));
  try {
    await Share.share({ title: d.title, text: d.text, url: d.url, ...(files.length ? { files } : {}) });
  } catch (e) {
    if (/cancel/i.test((e as Error)?.message ?? '')) throw new DOMException('Cancelado', 'AbortError');
    throw e;
  }
}

/** El WebView no trae navigator.share: se pone el de Android y las pantallas no cambian. */
export function installNative(): void {
  if (!isNative) return;
  Object.defineProperty(navigator, 'share', { configurable: true, value: nativeShare });
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
}
