// Operator-owned, additive capability catalog; clients pick a key, never a command or path.
export const contractVersion='vhq-ops-2026-12-03-v1';
export const roles=Object.freeze({
 A:{name:'المحركات',inputs:'نموذج Ollama مثبت ومسموح؛ تحقق الاسم والبصمة',done:'استجابة نموذج محلي للتحويل المصرح؛ لا بديل مدفوع'},
 B:{name:'التطوير',inputs:'مهمة تطبيق ثابتة، قاعدة Git وصورة Docker مثبتتان',done:'مرشح داخل العزل واجتياز F على نفس البصمة'},
 C:{name:'GitHub والتسليم',inputs:'مرشح مستقل ومقبول ووجهة مصرح بها',done:'طلب مراجعة واحد وفحص للرأس نفسه؛ لا دمج'},
 D:{name:'الجدولة والاستعادة',inputs:'معرّف طلب ثابت وعقد مسموح',done:'سجل متين، لا تكرار، توقف آمن عند نتيجة ملتبسة'},
 E:{name:'عزل التنفيذ',inputs:'صورة مثبتة، مهلة، مسار ثابت',done:'Docker بلا شبكة أو أسرار، وتسجيل نتيجة الفحص'},
 F:{name:'الجودة واعتماد الإصدار',inputs:'اختبارات مستقلة على معرّف النسخة وتقرير أمني',done:'قرار جاهزية مفسّر؛ أي نقص أو تطابق خاطئ يمنع الاعتماد'},
 G:{name:'الواجهات',inputs:'ملف React/TypeScript أو Flutter/Dart بحسب المسار',done:'مكوّن عربي وفحص RTL والوصول والفحص المستقل للإطار'},
 S:{name:'الأمان الدفاعي',inputs:'لقطة كود Git مصرح بها ومثبتة',done:'فحص ثابت مع نتائج محجوبة الحساسية؛ لا ادعاء بخلوّ التطبيق من الثغرات'}
});
export const taskCatalog=Object.freeze({
 'review-pilot':Object.freeze({title:'مراجعة التطبيق والقرار والأمان',role:'F + S',kind:'review',profile:null}),
 'build-pilot':Object.freeze({title:'بناء التطبيق التجريبي',role:'A → B → E → F',kind:'coding',profile:null}),
 'react-component':Object.freeze({title:'مكوّن واجهة React عربي',role:'A → G → E → F',kind:'coding',profile:'react'}),
 'flutter-component':Object.freeze({title:'مكوّن واجهة Flutter عربي',role:'A → G → E → F',kind:'coding',profile:'flutter'})
});
export const ownTask=key=>typeof key==='string'&&Object.hasOwn(taskCatalog,key)?taskCatalog[key]:null;
