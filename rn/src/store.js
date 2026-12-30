import { NativeModules } from 'react-native';

const S = NativeModules.WirdStore;

// Falls back to memory when the native module is missing (e.g. a JS-only run).
const mem = {};

export async function storeGet(key) {
  if (!S) return mem[key] ?? null;
  try { return await S.get(key); } catch (e) { return mem[key] ?? null; }
}

export async function storeSet(key, value) {
  mem[key] = value;
  if (!S) return;
  try { await S.set(key, value); } catch (e) {}
}

export async function storeRemove(key) {
  delete mem[key];
  if (!S) return;
  try { await S.remove(key); } catch (e) {}
}

export const TOKEN_KEY = 'session_token';
export const STATE_KEY = 'last_state';
export const USER_KEY = 'session_user';
