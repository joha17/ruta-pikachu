// Base de datos en el aparato (IndexedDB). Todo lo personal vive aquí y en los respaldos.

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Collection, Photo, PriceBook } from './model/types';
import type { PhotoMeta, SyncDoc } from './sync/merge';
import type { Token } from './sync/drive';
import type { Account } from './sync/firebase';

export interface Settings {
  theme?: 'light' | 'dark' | 'auto';
  lastBackup?: string;
  migratedAt?: string;
  /** Alertas disparadas ya vistas en este aparato (id del historial). */
  alertsRead?: Record<string, true>;
  /** Eligió empezar de cero en este aparato (con o sin las hojas de ejemplo). */
  started?: boolean;
  /** Eligió usar la app sin cuenta en este aparato: no se le vuelve a mostrar la pantalla de entrada. */
  local?: boolean;
}

/** Respaldo con Claude. Va aparte de los ajustes para que la clave nunca entre en un respaldo. */
export interface ClaudeCfg {
  on: boolean;
  key: string;
  model: 'claude-haiku-5-5' | 'claude-sonnet-5-5';
  /** Gasto acumulado estimado en este aparato (USD) y número de consultas. */
  spent: number;
  calls: number;
  /** Tope de gasto al mes (USD) para todo lo de Claude en este aparato. Sin poner: 30. */
  cap?: number;
  /** Mes (AAAA-MM) al que corresponde `monthSpent`. */
  month?: string;
  /** Gasto estimado de ese mes (USD). */
  monthSpent?: number;
  /** Gasto del mes en las explicaciones del aviso nocturno de Telegram (del gist). */
  night?: { month: string; spent: number };
}

/**
 * Aviso de alertas con la app cerrada: token de GitHub (solo gists) y el gist secreto donde se
 * copian las alertas. Solo de este aparato: nunca entra en un respaldo ni en Drive.
 */
export interface NubeCfg {
  token: string;
  gistId?: string;
  /** Lo último que se copió (para no volver a subir lo mismo). */
  hash?: string;
  /** Última copia correcta (ISO), cartas copiadas y las que no se pueden revisar de noche. */
  last?: string;
  cards?: number;
  skipped?: string[];
  /** Último aviso nocturno que vio el gist (AAAA-MM-DD) y si ya encontró el chat de Telegram. */
  remoteLast?: string;
  chat?: boolean;
  error?: string;
  /** Código de GitHub del último error (401 = token vencido o revocado). */
  status?: number;
  /** Cuándo vence el token de GitHub (ISO), según GitHub. */
  expires?: string;
}

/** Sincronización con Google Drive o con una cuenta. Solo de este aparato: nunca entra en un respaldo. */
export interface SyncState {
  on: boolean;
  /** Marca de este aparato para ids nuevos (ver keys.ts). */
  tag: string;
  /** Última copia conocida, con la hora de cada cambio. */
  doc: SyncDoc;
  /** Fotos que el documento tiene y este aparato aún no pudo bajar. */
  pending: Record<string, PhotoMeta>;
  token?: Token;
  /** Cuenta con la que se sincroniza. Sin esto, se usa Google Drive. */
  account?: Account;
  /** Última sincronización completa (ISO). */
  last?: string;
  /** Binder público: el archivo y cómo estaba la última vez que se subió (para no subirlo si no cambió). */
  pubId?: string;
  pubSig?: string;
  /** Con una cuenta: fotos que ya están en la nube (huella → desde cuándo) y qué día se miró la lista completa. */
  cloudPhotos?: CloudPhotos;
}

export interface CloudPhotos {
  day: string;
  at: Record<string, string>;
}

/** Respuesta de TCGdex guardada para no repetir llamadas (una por carta y día). */
export interface TcgCacheEntry {
  id: string; // "en/sv10-229"
  day: string;
  data: unknown;
}

import type { SavedReport } from './model/report';
import type { SavedAdvice } from './model/advice';
import type { SavedContext, SavedIdeas } from './model/ideas';

interface RutaDB extends DBSchema {
  kv: {
    key: 'collection' | 'prices' | 'settings' | 'claude' | 'sync' | 'nube' | 'informe' | 'consejo' | 'contexto' | 'ideas';
    value: Collection | PriceBook | Settings | ClaudeCfg | SyncState | NubeCfg | SavedReport | SavedAdvice | Record<string, SavedContext> | SavedIdeas;
  };
  photos: { key: string; value: Photo };
  tcg: { key: string; value: TcgCacheEntry };
}

const NAME = 'ruta-pikachu';
let dbp: Promise<IDBPDatabase<RutaDB>> | null = null;

export function db(): Promise<IDBPDatabase<RutaDB>> {
  dbp ??= openDB<RutaDB>(NAME, 1, {
    upgrade(d) {
      d.createObjectStore('kv');
      d.createObjectStore('photos', { keyPath: 'key' });
      d.createObjectStore('tcg', { keyPath: 'id' });
    },
  });
  return dbp;
}

export async function loadCollection(): Promise<Collection | undefined> {
  return (await (await db()).get('kv', 'collection')) as Collection | undefined;
}
export async function saveCollection(c: Collection): Promise<void> {
  await (await db()).put('kv', c, 'collection');
}
export async function loadPrices(): Promise<PriceBook | undefined> {
  return (await (await db()).get('kv', 'prices')) as PriceBook | undefined;
}
export async function savePrices(p: PriceBook): Promise<void> {
  await (await db()).put('kv', p, 'prices');
}
export async function loadSettings(): Promise<Settings> {
  return ((await (await db()).get('kv', 'settings')) as Settings | undefined) ?? {};
}
export async function saveSettings(s: Settings): Promise<void> {
  await (await db()).put('kv', s, 'settings');
}

/** Último informe de la colección hecho por Claude (solo de este aparato). */
export async function loadReport(): Promise<SavedReport | undefined> {
  return (await (await db()).get('kv', 'informe')) as SavedReport | undefined;
}
export async function saveReport(r: SavedReport): Promise<void> {
  await (await db()).put('kv', r, 'informe');
}

/** Último consejo de compras de Claude (solo de este aparato). */
export async function loadAdvice(): Promise<SavedAdvice | undefined> {
  return (await (await db()).get('kv', 'consejo')) as SavedAdvice | undefined;
}
export async function saveAdvice(a: SavedAdvice): Promise<void> {
  await (await db()).put('kv', a, 'consejo');
}

/** Contexto de cartas de Claude (clave → respuesta), solo de este aparato. */
export async function loadContexts(): Promise<Record<string, SavedContext>> {
  return ((await (await db()).get('kv', 'contexto')) as Record<string, SavedContext> | undefined) ?? {};
}
export async function saveContexts(c: Record<string, SavedContext>): Promise<void> {
  await (await db()).put('kv', c, 'contexto');
}
export async function loadIdeas(): Promise<SavedIdeas | undefined> {
  return (await (await db()).get('kv', 'ideas')) as SavedIdeas | undefined;
}
export async function saveIdeas(i: SavedIdeas): Promise<void> {
  await (await db()).put('kv', i, 'ideas');
}

export async function loadClaude(): Promise<ClaudeCfg | undefined> {
  return (await (await db()).get('kv', 'claude')) as ClaudeCfg | undefined;
}
export async function saveClaude(c: ClaudeCfg): Promise<void> {
  await (await db()).put('kv', c, 'claude');
}

export async function loadNube(): Promise<NubeCfg | undefined> {
  return (await (await db()).get('kv', 'nube')) as NubeCfg | undefined;
}
export async function saveNube(c: NubeCfg | null): Promise<void> {
  const d = await db();
  if (c) await d.put('kv', c, 'nube');
  else await d.delete('kv', 'nube');
}

export async function loadSync(): Promise<SyncState | undefined> {
  return (await (await db()).get('kv', 'sync')) as SyncState | undefined;
}
export async function saveSync(s: SyncState): Promise<void> {
  await (await db()).put('kv', s, 'sync');
}
export async function clearSync(): Promise<void> {
  await (await db()).delete('kv', 'sync');
}
export async function allPhotos(): Promise<Photo[]> {
  return (await db()).getAll('photos');
}

export async function photoKeys(): Promise<string[]> {
  return (await db()).getAllKeys('photos');
}
export async function getPhoto(key: string): Promise<Photo | undefined> {
  return (await db()).get('photos', key);
}
export async function putPhoto(p: Photo): Promise<void> {
  await (await db()).put('photos', p);
}
export async function deletePhoto(key: string): Promise<void> {
  await (await db()).delete('photos', key);
}

/** Guarda colección, precios y fotos de una sola vez (todo o nada). */
export async function replaceAll(c: Collection, p: PriceBook, photos: Photo[]): Promise<void> {
  const d = await db();
  const tx = d.transaction(['kv', 'photos'], 'readwrite');
  await tx.objectStore('photos').clear();
  await tx.objectStore('kv').put(c, 'collection');
  await tx.objectStore('kv').put(p, 'prices');
  for (const ph of photos) await tx.objectStore('photos').put(ph);
  await tx.done;
}

/**
 * Deja el aparato en blanco (todo o nada): cartas, precios, fotos, sesión, claves y respuestas de
 * Claude. Queda solo el tema. La caché de TCGdex son datos públicos y se conserva.
 */
export async function wipe(): Promise<void> {
  const tx = (await db()).transaction(['kv', 'photos'], 'readwrite');
  const kv = tx.objectStore('kv');
  const theme = ((await kv.get('settings')) as Settings | undefined)?.theme;
  await kv.clear();
  if (theme) await kv.put({ theme }, 'settings');
  await tx.objectStore('photos').clear();
  await tx.done;
}
