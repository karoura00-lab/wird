import { NativeModules, NativeEventEmitter } from 'react-native';

const M = NativeModules.WirdSpeech;
export const speechAvailable = !!M;
const emitter = M ? new NativeEventEmitter(M) : null;

export function onSpeech(handler) {
  if (!emitter) return () => {};
  const sub = emitter.addListener('wirdSpeech', handler);
  return () => sub.remove();
}

export function startListening(lang = 'ar-SA') {
  if (!M) return Promise.reject(new Error('no recogniser'));
  return M.start(lang);
}

export function stopListening() {
  if (M) M.stop();
}

export function destroyRecognizer() {
  if (M) M.destroy();
}

// Android's own error codes, said in Arabic so the learner knows what happened.
export function errorText(code) {
  switch (code) {
    case 1: return 'الشبكة مش متاحة.';
    case 2: return 'مفيش شبكة.';
    case 3: return 'المايك مش راضي يسجّل.';
    case 5: return 'مسمعتش حاجة، جرّب تاني.';
    case 6: return 'مسمعتش حاجة، جرّب تاني.';
    case 7: return 'مسمعتش حاجة واضحة، جرّب تاني.';
    case 9: return 'المايك مش مسموح. فعّل الصلاحية من إعدادات التطبيق.';
    case 12: return 'التعرّف على الكلام العربي مش متاح على الجهاز.';
    case 13: return 'التعرّف على الكلام العربي مش متاح على الجهاز.';
    case 14: return 'الخدمة مشغولة، جرّب بعد لحظة.';
    default: return 'التعرّف على الكلام مش راضي يشتغل على الجهاز ده.';
  }
}
