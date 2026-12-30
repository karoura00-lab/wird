// وِرد بلس: باقة واحدة، دفعة واحدة، بتتفعّل بإيد من صفحة الأدمن.
// مفيش تأكيد دفع تلقائي في أي مكان — الطلب بيفضل pending لحد ما حد يفعّله.
export const PLUS = {
  price: Number(process.env.PLUS_PRICE_EGP || 1000),
  payUrl: process.env.PLUS_PAY_URL || 'https://ipn.eg/S/fatmakarora/instapay/5A5pHJ',
  payHandle: process.env.PLUS_PAY_HANDLE || 'fatmakarora@instapay',
  freeListens: Number(process.env.PLUS_FREE_LISTENS || 3),
  freeNewVerses: Number(process.env.PLUS_FREE_NEW_VERSES || 5),
};

export const PLUS_FEATURES = [
  { key: 'new', title: 'آيات جديدة من غير حد', free: `٥ آيات جديدة في اليوم`, plus: 'بلا حد — زي ما تحب' },
  { key: 'listen', title: '«سمّع» بالتقييم التلقائي', free: `٣ مرات في اليوم`, plus: 'بلا حد' },
  { key: 'analysis', title: 'تحليل التقدم المفصّل', free: 'ملخص بس', plus: 'كل آية وحالتها + سجل الالتزام' },
  { key: 'reciter', title: 'اختيار القارئ', free: 'مشاري العفاسي', plus: 'أكتر من قارئ' },
  { key: 'offline', title: 'تحميل السورة للسمع أوفلاين', free: '—', plus: 'متاح' },
  { key: 'ads', title: 'إعلانات', free: 'ممكن تظهر', plus: 'مفيش' },
];

// يوم المستخدم هو اللي يهم، مش يوم السيرفر: العميل بيبعت فرق التوقيت بالدقايق.
export function localDay(offsetMin, now = new Date()) {
  const off = Number.isFinite(offsetMin) ? offsetMin : 0;
  return new Date(now.getTime() - off * 60000).toISOString().slice(0, 10);
}
