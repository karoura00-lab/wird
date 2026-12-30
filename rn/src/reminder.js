import { NativeModules } from 'react-native';

const R = NativeModules.WirdReminder;

export const reminderAvailable = !!R;

export async function getReminderState() {
  if (!R) return { enabled: false, hour: 20, minute: 0 };
  try { return await R.getState(); } catch (e) { return { enabled: false, hour: 20, minute: 0 }; }
}

export function setDailyReminder(hour, minute) {
  if (!R) return Promise.reject(new Error('التذكير مش متاح'));
  return R.setDaily(hour, minute);
}

export function cancelDailyReminder() {
  if (!R) return Promise.resolve(true);
  return R.cancel();
}

export const toArTime = (h, m) => {
  const pad = (n) => (n < 10 ? '0' + n : String(n));
  return `${pad(h)}:${pad(m)}`;
};
