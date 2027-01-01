# وِرد — نسخة الموشن والـUX

- المشروع على فيرسل: **wird** — `prj_aTKvRGBjLsNdgj0FSH9tCcPlkruM`
- التيم: `team_FzfEx89qXXz1BiOXU4vuUvlY`
- اللينك الحالي: https://wird-iota-ten.vercel.app
- Framework: **Other** · Build command: **فاضي** · Output directory: **الجذر** (الملفات الثابتة + `api/`)

## الملفات اللي اتغيّرت في النسخة دي
- `styles.css` — طبقة حركة هادية (نفس الهوية: كريمي وذهبي ومارون، مفيش أي لون أو شكل جديد): دخول كل خطوة في ٠.٤ ثانية، كارت الآية بيدخل أهدى، نقط الخطوات بتتعبّى، كشف الآية المخبّية بقى بـtransition ناعم، هالة خفيفة حول زرار التلاوة وقت التشغيل، مربعات الآيات بتظهر ورا بعضها، وحالة «اتقيّم» على زر التقييم. كل الحركة بتقف لو الجهاز طالب تقليل الحركة.
- `app.js` — زر التقييم بقى بيبان عليه إنه اتختار (إطار ذهبي + ✓ والباقي بيهدى) وبعدها الشاشة بتتحرك بعد ~٠.٤ ثانية بدل ما تقفز فورًا؛ ضغطة واحدة بس مسموحة؛ السكرول بعد ما تخلص الآية بيحترم تقليل الحركة.
- `index.html` — بار «حمّل التطبيق» بقى يظهر **بس بعد الدخول** (قبل كده كان بيقعد فوق شاشة الدخول)، وبلوك SEO الجديد.
- `sw.js` — `VERSION` بقى `wird-v4`.
- باقي الملفات (`api/`, `lib/`, `listen.js`, `data/quran.json`, `assets/`, `icons/`, `vercel.json`, `wird.apk`, `version.json`, `admin.html`, `download.html`) زي ما هي ومحطوطة في الزيب عشان النشر يبقى كامل. `data/quran.json` و`assets/amiri-quran.ttf` مش متغيّرين.

## متغيرات البيئة
مفيش جديد — كله موجود على المشروع بالفعل: `DATABASE_URL`, `ADMIN_PASSWORD`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `CRON_SECRET`، واختياري `PLUS_PRICE_EGP`, `PLUS_PAY_URL`, `PLUS_PAY_HANDLE`, `PLUS_FREE_LISTENS`, `PLUS_FREE_NEW_VERSES`.
`vercel.json` فيه cron للتذكيرات (`/api/push/run?window=90` الساعة ١٨:٣٠ UTC) — سيب الـcrons زي ما هي وقت النشر.

## بعد النشر
1. https://wird-iota-ten.vercel.app/ — شاشة الدخول من غير بار التحميل، وبعده البار بيظهر.
2. جلسة كاملة: اسمع ← ردّد ← خبّي ← سمّع ← تقييم.
3. `/download` و `/admin` و `/version.json` لازم يرجّعوا 200.
