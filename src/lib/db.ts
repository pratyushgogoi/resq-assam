import { openDB, type IDBPDatabase } from 'idb';
import type { FloodReport } from '../types';

const DB_NAME = 'resq-assam-offline';
const DB_VERSION = 1;
const STORE_QUEUE = 'report_queue';
const STORE_CACHE = 'kv_cache';

let dbPromise: Promise<IDBPDatabase> | null = null;

function getDb() {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE_QUEUE)) {
          db.createObjectStore(STORE_QUEUE, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_CACHE)) {
          db.createObjectStore(STORE_CACHE);
        }
      }
    });
  }
  return dbPromise;
}

export async function enqueueOfflineReport(report: FloodReport): Promise<void> {
  const db = await getDb();
  await db.put(STORE_QUEUE, { ...report, synced: false });
}

export async function getQueuedOfflineReports(): Promise<FloodReport[]> {
  const db = await getDb();
  return (await db.getAll(STORE_QUEUE)) as FloodReport[];
}

export async function removeQueuedReport(id: string): Promise<void> {
  const db = await getDb();
  await db.delete(STORE_QUEUE, id);
}

export async function clearQueuedReports(): Promise<void> {
  const db = await getDb();
  await db.clear(STORE_QUEUE);
}

export async function cacheData(key: string, value: unknown): Promise<void> {
  const db = await getDb();
  await db.put(STORE_CACHE, value, key);
}

export async function readCachedData<T>(key: string): Promise<T | undefined> {
  const db = await getDb();
  return (await db.get(STORE_CACHE, key)) as T | undefined;
}
