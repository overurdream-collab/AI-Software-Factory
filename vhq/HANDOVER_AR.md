# VHQ — سجل التسليم والاستئناف / 2026-11-27
حالة الوثيقة: نقطة توقف قبل كتابة موصل PostgreSQL. هذا سجل هندسي وليس اعتماداً إنتاجياً.
## 1. الهدف والقرار الملزم
إنجاز دورة واحدة حقيقية: تكليف من VHQ → حفظ → إسناد → توليد مصرح → إصلاح مستودع تجريبي → اختبارات مستقلة → PR وCI → أدلة في VHQ. لا توسع قبل اكتمالها. أوقف تطوير الواجهات والمحركات والاجتماعات والأقسام الجديدة مؤقتاً. الميزانية الإضافية صفر؛ لا استضافة مدفوعة، لا دمج آلي، لا تغيير مشاريع أخرى. اختيار المالك: PostgreSQL محلي داخل Docker بدلاً من Neon حتى إثبات الدورة. إغلاق الجهاز يوقف الخدمة؛ ليست استضافة 24/7.
## 2. المراجع والملكية
- Repo: overurdream-collab/AI-Software-Factory.
- VHQ branch: feat/vhq-enterprise-ui؛ آخر رأس محلي مؤكد قبل التوثيق b5225514e312f496746bc98f0abf7c8f35da058c؛ مسار Windows F:\AI-VHQ.
- فرع الأساس feat/vhq-foundation، PR #18 مسودة عند آخر معرفة؛ لم يُعد التحقق من حالة PR اليوم.
- المصنع: coord/parallel-execution-v1، عقد docs/COORDINATION.md، الأساس المثبت للتنسيق 47d5f98f46bcb82ac612266efcb336f672ddb956. الوكلاء A المحركات، B عامل المستودع، C GitHub، D الحالة والحجوزات، E التشغيل والعزل، F القبول المستقل. لا تعدل ملفاتهم من فرع VHQ. DeepSeek مشغول بمهمة أخرى حسب المالك. فرع central لم يظهر في البحث السابق؛ لا يعتبر ذلك دليلاً على عدم وجود عمل محلي.
- راجع [README](README.md) وملفات المصنع الفعلية عند التكامل؛ لا تستنتج أن فرع VHQ يتضمن أحدث نواة المصنع.
## 3. بيئة العمل
Windows 11، PowerShell، Node.js 24.18.1 بحسب سجل سابق، RAM 8 GB وIntel GPU مدمج. Docker Desktop موجود. npm.ps1 محجوب بسياسة التنفيذ؛ استخدم npm.cmd دون تغيير السياسة. PostgreSQL images موجودة مسبقاً: 16، 16-alpine، 17، 17-alpine وpgvector:pg16. لا تحميل جديد. توجد قواعد مقوتي وChatwoot وغيرها؛ لا توقفها ولا تمس بياناتها. منفذ 55433 محجوز لحاوية MCIAS المتوقفة، واختير 55432 بعد فحص Docker وWindows.
## 4. سجل الواجهة والوظائف
- 3307573: هوية RTL داكنة؛ HTML/CSS/JS، ليست React ولا 3D.
- e392198: قراءة نشاط قضايا A–F (#11–16) من GitHub؛ حالة القضية ليست heartbeat.
- e3c0471: مراقبة SQLite للقراءة فقط عبر VHQ_FACTORY_DB، إسقاط الحقول الحساسة، 10 ثوان تحديث.
- b92a2e0 / 13ee0cc / 4642ddc: سبعة مزودين بصف واحد لكل مزود (اسم، حالة، قائمة النموذج، زر فحص). Codex غير مربوط؛ Gemini/Groq/Cerebras كتالوج فقط؛ DeepSeek رصيد فقط؛ اختبارات OpenRouter/OpenCode مشروطة.
- 812c757 / 5a9c70d / f9cd20d: نهاري/ليلي وحفظ التفضيل، ساعة صنعاء، مكاتب أولية، مؤشرات من البيانات.
- 3d73f82 / d313924 / b522551: استبدال البطاقات بمشهد SVG متصل، ست شخصيات، حوار بالنقر، استدعاء اجتماع بصري وعودة، نشاط ومؤشرات، نقل مسودة تكليف إلى مكتب الرئيس التنفيذي. لا اجتماع حي، لا محادثة حقيقية مع عامل، لا إثبات لمطابقة الصور أو اختبار المتصفح. فحص صياغة JS ومعرفات DOM نجح؛ ليس اختبار قبول وظيفي.
- المطلوب بصرياً لاحقاً: مطابقة التصميمين النهاري والليلي المعتمدين، مقر واحد ثلاثي الأبعاد، حركة حقيقية مستندة إلى أحداث، اجتماعات وتفاعل مباشر، لوحة مؤشرات كاملة. مجمد حتى نجاح الدورة الأولى.
## 5. المحركات وضوابطها
Codex CLI 0.156.1 كان متصلاً بحساب ChatGPT وبلغ حد الاستخدام (رسالة إعادة المحاولة 28 نوفمبر 2026 10:33 PM، timezone غير مثبت). OpenCode 1.19.5 في WSL Ubuntu-24.04، خادم محلي 4096، Basic Auth، VHQ_OPENCODE_PASSWORD وVHQ_ENABLE_FREE_PILOT=1. نجحت استجابة مجانية سابقة حسب سجل المشغل ثم بلغ رصيد مجاني حده؛ لا ضمان للحصة الحالية. OpenRouter: OPENROUTER_API_KEY، كتالوج 11 نموذجاً مجانياً سابقاً؛ فلترة :free وتسعير صفر، اختبار جمع اصطناعي واحد وموافقة صريحة وعدم fallback مدفوع؛ لا دليل تنفيذ حي نهائي. DeepSeek: DEEPSEEK_API_KEY، رصيد سابق صفر، GET balance فقط. Gemini/Groq/Cerebras: GEMINI_API_KEY/GROQ_API_KEY/CEREBRAS_API_KEY؛ لا توليد قبل إثبات أهلية وسقف تكلفة. لا مفاتيح في الوثائق أو Git أو prompts. لا تعتبر الكتالوج إثبات استجابة.
## 6. PostgreSQL — ما تم على جهاز المالك
الحاوية factory-postgres، الصورة postgres:17-alpine الموجودة محلياً، PostgreSQL 17.11 مثبت من SHOW server_version. DB factory_db، schema factory، admin factory_admin، تطبيق factory_app، port 127.0.0.1:55432 -> 5432، volume factory_pgdata:/var/lib/postgresql/data، restart unless-stopped، memory 512m، cpus 1، health pg_isready كل 10s / timeout 5s / retries 5. عدم تعرض المنفذ مباشرة للشبكة لا يعادل اعتماداً أمنياً.
أوامر الإنشاء الأصلية محفوظة للتوثيق فقط؛ لا تعِد تنفيذها على قاعدة قائمة ولا تولد كلمة مرور جديدة:
```powershell
$env:POSTGRES_PASSWORD = [guid]::NewGuid().ToString("N")
docker volume create factory_pgdata
docker run -d --pull never --name factory-postgres --restart unless-stopped --memory=512m --cpus=1 -e POSTGRES_USER=factory_admin -e POSTGRES_PASSWORD -e POSTGRES_DB=factory_db -p 127.0.0.1:55432:5432 -v factory_pgdata:/var/lib/postgresql/data --health-cmd="pg_isready -U factory_admin -d factory_db" --health-interval=10s --health-timeout=5s --health-retries=5 postgres:17-alpine
```
DDL الذي نفذ بنجاح:
```sql
CREATE SCHEMA IF NOT EXISTS factory;
CREATE TABLE factory.factory_state (
 id INTEGER PRIMARY KEY CHECK (id = 1),
 payload JSONB NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
 revision BIGINT NOT NULL DEFAULT 0 CHECK (revision >= 0),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO factory.factory_state (id,payload)
VALUES (1,jsonb_build_object('version',1,'tasks',jsonb_build_array()))
ON CONFLICT (id) DO NOTHING;
```
الحالة المؤكدة: id=1، payload={"tasks":[],"version":1}، revision=0، updated_at=2026-11-26 21:14:39.175031+00. ليست هناك بيانات مصنع منقولة. تصميم singleton JSONB متوافق مبدئياً مع SQLite؛ ليس مخطط 13 جدولاً علائقياً معتمداً. لا تنشئ نسخة ثانية من scheduler أو state. جدول المشاريع/الوكلاء/العمال/المهام/الاعتماديات/المحاولات/الحجوزات/النبض/المخرجات/المراجعات/التسليم/الموارد/audit اقتراح مؤجل لا يُنفذ دون قرار وترحيل.
## 7. الأدلة والاختبارات
مصدر الأدلة: مخرجات PowerShell التي لصقها المالك بالمحادثة؛ ليست CI مستقلاً.
- SELECT current_database(),current_user,now() أعاد factory_db/factory_admin، 2026-11-26 21:06:38.280307+00.
- Test-NetConnection 127.0.0.1 -Port 55432: TcpTestSucceeded=True.
- TCP psql داخل الحاوية على 127.0.0.1:5432 بالمستخدم الإداري: ناجح؛ اختبار host.docker.internal لم تُرسل نتيجته.
- \dt قبل الإنشاء: Did not find any relations. خطأ Get-Process كان بسبب لصق PS F:\AI-VHQ> مع الأمر وليس فشل قاعدة.
- SHOW server_version: 17.11؛ \dn: factory ملك factory_admin، public ملك pg_database_owner.
- CREATE TABLE وINSERT 0 1 ناجحان؛ \d أثبت PK و3 CHECK المذكورة.
- UPDATE revision=-1: رفض factory_state_revision_check؛ بقي revision=0. اختبار UPDATE ثم ROLLBACK أكد المالك تنفيذه، لم يرسل تفاصيله.
- التزامن الحقيقي: Start-Job حجز SELECT FOR UPDATE وpg_sleep(60)، pg_stat_activity PID 777 active/PgSleep، معاملة ثانية lock_timeout=3s رفضت الحجز: ERROR canceling statement due to lock timeout / while locking tuple (0,1). الأولى ROLLBACK؛ السجل بقي revision=0 والمهام فارغة. المحاولات الأولى المتسلسلة لم تثبت التزامن.
- حساب factory_app: المالك أكد إتمام الأوامر دون لصق المخرجات. أوامر الإنشاء/GRANT واختبار SELECT ورفض DROP موضحة أدناه؛ لا تعتبر صلاحياته مثبتة مستقلاً حتى إعادة فحص غير مدمر.
- npm.cmd ls pg --all قبل التثبيت: empty. المالك أكد تثبيت pg --save-exact واختبار Node.js الأخير بكلمة «تم» فقط؛ الإصدار الفعلي ونتيجة الاستعلام غير مرفقين. لا تدّع نجاح اتصال Node مثبت بالمخرجات.
## 8. الصلاحيات والأسرار
الأوامر السابقة (مرجع فقط، لا تكرر CREATE ROLE أو password reset):
```sql
CREATE ROLE factory_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT CONNECT ON DATABASE factory_db TO factory_app;
GRANT USAGE ON SCHEMA factory TO factory_app;
GRANT SELECT, UPDATE ON factory.factory_state TO factory_app;
```
كلمة المرور عينت عبر psql \password factory_app حسب تأكيد المالك. لا تخزن كلمات المرور في Git. لا تستخدم admin في runtime. تحقق من effective privileges وPUBLIC grants قبل الاعتماد. لا تختبر DROP مجدداً؛ استخدم has_table_privilege وملكية الجدول وhas_schema_privilege. لا تعتبر SELECT/UPDATE حماية من تلف payload؛ أضف تحققاً من version/tasks وقيود الترحيل عند التكامل.
الملفات المحلية غير المتتبعة المؤكدة قبل npm install: opencode-api.json، vhq-local.sqlite، vhq-local.sqlite-shm، vhq-local.sqlite-wal. لا ترفعها ولا تحذفها ولا تستخدم git add .؛ لا تنسخ SQLite أثناء الكتابة دون backup متسق. package.json غير موجود على رأس GitHub الذي فُحص؛ npm قد يكون أنشأ package.json وpackage-lock.json محلياً، وهما غير مفحوصين بعد. لا ترفع node_modules أو أسرار env. كلمة مرور PGPASSWORD الحالية تخص factory_app بعد آخر خطوة، وليس admin؛ المتغيرات مؤقتة لكل PowerShell.
## 9. الاستئناف من النقطة الحالية — لا تعُد إلى الإنشاء
أوقف التوسع. لا تبدأ بإنشاء قاعدة أو إعادة تعيين كلمات المرور. شغّل Docker إن توقف الجهاز، وافحص فقط:
```powershell
docker ps --filter name=factory-postgres
docker exec factory-postgres pg_isready -U factory_admin -d factory_db
git branch --show-current
git status --short
npm.cmd ls pg --depth=0
```
في PowerShell جديد:
```powershell
$env:PGHOST = "127.0.0.1"
$env:PGPORT = "55432"
$env:PGDATABASE = "factory_db"
$env:PGUSER = "factory_app"
$secret = Read-Host "Factory App Password" -AsSecureString
$env:PGPASSWORD = [System.Net.NetworkCredential]::new("", $secret).Password
```
اختبار Node الفعلي (لا يطبع كلمة المرور):
```powershell
node -e "const {Client}=require('pg');const c=new Client({connectionTimeoutMillis:5000});(async()=>{try{await c.connect();const r=await c.query('SELECT current_database(), current_user, revision, payload FROM factory.factory_state WHERE id=1');console.log(r.rows);}catch(e){console.error(e.message);process.exitCode=1;}finally{await c.end();}})();"
```
لا ترسل payload إذا احتوى لاحقاً بيانات حساسة. لا تشغل أوامر الإنشاء مجدداً.
## 10. خريطة الكود الحالية والخطوة التالية الدقيقة
- vhq/registry.mjs: SQLite مستقل يحفظ projects/assignments/dependencies/pilot_runs/audit، callbacks متزامنة، لا dispatch. لا ترحله الآن.
- vhq/runtime-monitor.mjs: projectRuntime(state,now) يتحقق من version=1/tasks، يسقط الأسرار، يحسب الحالات، readRuntime يقرأ SQLite فقط. لا يعتبر lease إثبات heartbeat.
- vhq/dashboard-server.mjs: endpoint GET /api/runtime يستدعي runtimeReader() تزامنياً؛ يلزم await runtimeReader() عند إضافة async PG adapter. بقية endpoints تبقى كما هي.
- vhq/start-dashboard.mjs: يبدأ registry المحلي، server على 127.0.0.1:8787، token عشوائي ساعة، يغلق registry عند SIGINT/SIGTERM. يلزم إغلاق pool عند الإنهاء.
- المصنع src/sqlite-store.mjs على coord/parallel-execution-v1: factory_state(id=1,payload TEXT)، BEGIN IMMEDIATE، callback sync، COMMIT/ROLLBACK. src/leases.mjs يطبق claim/submit/review/failExecution. العقد الأوسع يشمل attempts/resources/delivery/independent acceptance؛ يجب إعادة قراءة نسخة D المنسقة الفعلية قبل موصل الكتابة.
- الخطوة التالية الوحيدة: موصل قراءة PostgreSQL في vhq/ (مثلاً postgres-runtime.mjs)، opt-in صريح VHQ_RUNTIME_BACKEND=postgres، pg Pool محدود (مثلاً 2)، timeout واستعلام ثابت parameterized حيث يلزم، قراءة payload وrevision مع حد الحجم، projectRuntime، إرجاع unavailable عند الفشل دون fallback صامت، عدم تسريب الأسرار؛ await في endpoint، إغلاق pool. اختبارات mocks وlive read على factory_app، فحص /api/runtime بعد token، مقارنة revision مع SQL. لا تعديل UI أو ملفات A–F. تثبيت dependency وlockfile بعد فحص النسخة المحلية وتنسيق الملكية.
- بعد قبول القراءة: اتفق مع D على موصل كتابة PostgreSQL المتوافق مع transact(fn): BEGIN، SELECT ... FOR UPDATE، تحقق JSON، callback sync، UPDATE revision=revision+1/updated_at، COMMIT/ROLLBACK، تحرير client في finally. لا شبكة/نموذج داخل transaction؛ لا إعادة محاولة غير idempotent عمياء. اختبار عميلين، rollback، رفض callback async، انهيار واستعادة، fencing، مراجعة مستقلة، عدم تكرار تسليم. لا تشغل SQLite وPG كمصدر كتابة مزدوج لنفس المهام.
- بعدها adapter مدخل VHQ→TaskSpec مصرح، تحديد repo/commit/allowedPaths/testPlan/limits من المشغل، تثبيت عقد إصدار، نقل تكليف واحد من المقر دون فقد أو تكرار، لا إرسال بيانات خاصة. اختبار نموذج مجاني حي، B/E تنفيذ، F اختبار أحمر قبل/أخضر بعد، C PR، F تحقق commit/tree/CI، إظهار أدلة في VHQ. لا تعتبر accepted=delivered.
## 11. معيار إغلاق المرحلة
القاعدة تعمل والقيود والتزامن مثبتان. الصلاحيات واتصال pg مؤكدان لفظياً فقط؛ يطلب دليل منقح عند استئناف العمل. لا يوجد adapter PostgreSQL فعلي في VHQ بعد، ولا ترحيل ولا ربط مصنع حي. لا قاعدة سحابية، لا تشغيل مستقل بعد إغلاق الجهاز. لا اعتماد إنتاجي أو ادعاء تطابق بصري. كل تقدم لاحق يسجل في هذه الوثيقة مع SHA ونتيجة الاختبار والعائق والملفات المتغيرة. لا تعد للخلف إلا عند فشل دليل محدد.

## 12. استئناف 2026-11-27 — موصل القراءة منفذ، القبول معلق
- d5484fc: vhq/postgres-runtime.mjs، قراءة محدودة 8 MiB، revision نصي، إسقاط الأسرار، Pool بحد 2، مهلات، جلسات read-only، محلي factory_app فقط، لا fallback صامت.
- 31d22bf: await runtimeReader() في API.
- a8c20ac: اختيار VHQ_RUNTIME_BACKEND=postgres وإغلاق pool؛ SQLite intake محفوظ.
- 7cc0daa: أربعة اختبارات mock واختبار حي opt-in؛ لم تُنفذ بعد على جهاز المالك. لا اعتماد للربط قبل نتائج فعلية. pg مثبت حسب إفادة المالك فقط، لا package manifest/lockfile مرفوعين بعد.
- الاستئناف: git pull origin feat/vhq-enterprise-ui (لا git add .)، تحقق من pg، اضبط متغيرات PG كما في القسم 9، ثم $env:VHQ_TEST_POSTGRES='1'؛ node --test vhq/postgres-runtime.test.mjs. بعد نجاحه $env:VHQ_RUNTIME_BACKEND='postgres'؛ node vhq/start-dashboard.mjs، تحقق من API /api/runtime باستخدام رمز المشغل دون مشاركته. المطلوب snapshot ومصدر postgresql:factory.factory_state وrevision مطابق لـ SQL. لا تكتب أي بيانات ولا تنقل SQLite الآن. الخطوة اللاحقة بعد القبول: موصل كتابة منسق مع D. لا تعديل UI أو A–F في هذه الدورة.

## 13. قبول اختبار موصل القراءة الحي — 2026-11-27
مصدر الدليل: مخرجات PowerShell التي أرسلها المالك من F:\AI-VHQ؛ لا ادعاء بتشغيل CI مستقل.
- المحاولة الأولى: 4 pass / 1 fail، PostgreSQL local application configuration required. ضبط PGHOST=127.0.0.1 وPGPORT=55432 وPGDATABASE=factory_db وPGUSER=factory_app وكلمة المرور عبر Read-Host -AsSecureString.
- المحاولة الثانية: 4 pass / 1 fail؛ unavailable بدلاً من snapshot. تشخيص مباشر بمكتبة pg أعاد SQLSTATE 28P01 (password authentication failed for factory_app). لم يتطلب الإصلاح تعديل الكود أو إعادة إنشاء القاعدة. أعيد تعيين كلمة مرور التطبيق وحده عبر psql \\password factory_app ثم تحديث PGPASSWORD في الجلسة. لا تحفظ القيمة في المستودع.
- الاختبار النهائي: node --test vhq/postgres-runtime.test.mjs مع VHQ_TEST_POSTGRES=1. tests=5 pass=5 fail=0 skipped=0 cancelled=0 duration_ms=1209.8461. الاختبار الحي 773.7265ms. أربعة اختبارات محاكاة واختبار حي واحد. Snapshot revision=0 counts={queued:0,running:0,review:0,accepted:0,blocked:0,expired:0,unexpired:0}. هذا يثبت قراءة Node.js الفعلية بحساب التطبيق، وليس كتابة المصنع أو تشغيل العامل.
- الحالة: موصل قراءة PostgreSQL مقبول في اختبار المكون. نقطة الاستئناف الوحيدة التالية: اختبار endpoint المقر /api/runtime عبر تشغيل VHQ_RUNTIME_BACKEND=postgres، استخدام رمز المشغل محلياً دون مشاركته، مقارنة source وrevision وcounts مع SQL. اترك بيانات SQLite intake كما هي. لا ترحيل أو كتابة أو توسع قبل نجاح الاختبار.
- إصدار pg المحلي وملف الاعتماديات/lockfile لا يزالان بحاجة للتوثيق بعد فحصهما؛ لا ترفع ملفات opencode-api.json أو SQLite أو node_modules أو الأسرار. صلاحية القراءة بحساب التطبيق مثبتة الآن؛ فحص الصلاحيات السلبية التفصيلي غير مرفق. لا يعد هذا اعتماداً إنتاجياً.

## 14. مرشح موصل الكتابة — 2026-11-27
- المالك أكد إتمام اختبار API /api/runtime بكلمة «تم» فقط؛ لا توجد مخرجات source/revision مرفقة. لا يعد دليلاً مستقلاً على التكامل.
- تمت قراءة src/sqlite-store.mjs على coord/parallel-execution-v1 وعلى coord-v1/d-recovery؛ الأخير يستدعي normalizeDeliveryFailures من src/attempt-store.mjs قبل callback. لذلك موصل الكتابة يطلب normalizer صريحاً من D ولا يكرر تنفيذه أو يتجاهله. لم نعدل ملفات D أو ندمجها.
- f9b8d56: vhq/postgres-store.mjs مرشح غير مفعل. transact(fn) يستخدم BEGIN وSELECT FOR UPDATE ومهلات وحجم محدود وUPDATE parameterized مع revision+1 وCOMMIT/ROLLBACK؛ يرفض callback async ويتوقف عند غموض commit دون إعادة تلقائية. close يغلق pool. لا تشغيل كتابة أو ترحيل في المقر.
- 6f8eff5: vhq/postgres-store.test.mjs خمسة اختبارات mock؛ النتائج لم ترد بعد. الخطوة التالية: git pull origin feat/vhq-enterprise-ui ثم node --test vhq/postgres-store.test.mjs. بعد نجاحها تنسيق مراجعة D واختبار PostgreSQL حي في قاعدة اختبار مستقلة، لا على سجل الحالة الفعلي. لا تفعّل الكتابة قبل اختبار rollback والتزامن وfencing والاستعادة والتوافق مع D. لا توسع UI أو محركات. لم توثق نسخة pg أو lockfile بعد.

## 15. اختبار كتابة حي معزول — 2026-11-27
أكد المالك انتهاء اختبارات mock للكتابة بكلمة «تم» دون إرفاق العدادات. أضيف vhq/postgres-store.live.test.mjs؛ opt-in VHQ_TEST_POSTGRES_WRITE=1، يرفض أي PGDATABASE غير factory_test_db، يستخدم factory_app، يختبر rollback ورفض thenable وثمانية تحديثات متزامنة وزيادة revision ثم إزالة حقل الاختبار. normalizer بديل فارغ هنا لاختبار التخزين فقط؛ توافق D وfencing والاستعادة لم يعتمد بعد. ينشأ factory_test_db مرة واحدة داخل الحاوية القائمة بواسطة admin مع schema factory ونسخة فارغة من جدول factory_state وGRANT CONNECT/USAGE/SELECT/UPDATE للتطبيق. لا تغيير لقاعدة factory_db. بعد الاختبار أعد PGDATABASE=factory_db وأزل VHQ_TEST_POSTGRES_WRITE. لا تفعّل موصل الكتابة في المصنع قبل مراجعة D. نتائج الاختبار الحي معلقة.

## 16. تكامل D مع PostgreSQL — اختبار الاستعادة المثبت المرجع
- المالك أكد اختبار الكتابة الحية والاستعلام بكلمة «تم» دون نتائج رقمية؛ الاختبارات الخمسة mock مثبتة بمخرجات فعلية، نتيجة الكتابة الحية غير مرفقة.
- 42ec56a: vhq/postgres-d-recovery.live.test.mjs. يستخدم دوال D الأصلية من worktree نظيف مثبت على 0c1ba9cf9f55606b79b796f89aae9b6fade0e23d، دون نسخ أو تعديل src. يختبر enqueueSpec وclaim وsubmit وreview وnormalizeDeliveryFailures عبر PostgresStore. قاعدة factory_test_db فقط؛ مهلة افتراضية، إغلاق وإعادة فتح pool، رفض الرمز القديم وتراجع المعاملة، رفض المراجعة الذاتية، حفظ accepted ومحاولتي expired/submitted. خمسة commits ثم تنظيف fixture الناجح. لا يدعي قتل عامل حقيقي أو إثبات F أو PR أو تشغيل نموذج؛ المراجعة والأثر اصطناعيان. إذا فشل الاختبار بعد enqueue يحفظ fixture للتشخيص ولا يمسح الحالة تلقائياً.
- تشغيل من F:\\AI-VHQ: git pull origin feat/vhq-enterprise-ui؛ git fetch origin coord-v1/d-recovery؛ git worktree add --detach F:\\AI-VHQ-D-TEST 0c1ba9cf9f55606b79b796f89aae9b6fade0e23d؛ اضبط PG كما سابقاً مع PGDATABASE=factory_test_db، VHQ_D_WORKTREE=F:\\AI-VHQ-D-TEST، VHQ_TEST_POSTGRES_D=1، VHQ_TEST_POSTGRES_WRITE=1؛ node --test vhq/postgres-store.live.test.mjs vhq/postgres-d-recovery.live.test.mjs. توقع 2 pass 0 skipped. بعد النجاح أعد PGDATABASE=factory_db وأزل متغيرات opt-in. لا تدمج أو تفعل كتابة المصنع قبل مراجعة D وF ودليل انقطاع حقيقي.

## 16. تكامل اختبار الاستعادة مع D — 2026-11-27
- المالك أكد إتمام اختبار الكتابة الحي والاستعلام بكلمة «تم» دون مخرجات فعلية؛ قبول الدليل التفصيلي معلق. اختبارات mock للكتابة 5/5 مثبتة بمخرجات PowerShell السابقة.
- 3977e5dbe1163a1c558d5228bf63cf1d3e9c2fe1: vhq/postgres-recovery.live.test.mjs يستعمل كود D الأصلي من coord-v1/d-recovery المثبت بـ Git blob SHA: intake.mjs=9239a6bc4f562b38ae2c2500859b70ed5fd7140b، attempt-store.mjs=79a73b72e954378cc9edf978f8b035499962ff49، leases.mjs=60fc8bef83ec4b026fc3691bf427167628131294. يجلب المستخدم الفرع بواسطة git fetch origin coord-v1/d-recovery، ويستخرج الاختبار blobs إلى مجلد مؤقت ويتحقق من SHA قبل import. لا نسخ دائم ولا تعديل لملفات D.
- الاختبار opt-in VHQ_TEST_POSTGRES_RECOVERY=1، يرفض أي قاعدة غير factory_test_db، يستخدم حساب factory_app، enqueueSpec وclaim وsubmit وreview وnormalizeDeliveryFailures. يغلق pool ويعيد فتحه، يحاكي انتهاء الحجز بوقت اصطناعي، يتحقق من رفض token قديم دون تغيير snapshot، يمنع self-review، يثبت accepted وexpired/submitted وrevision+5، ثم يحذف بيانات fixture الخاصة به. عند الفشل بعد الحفظ قد تبقى fixture في قاعدة الاختبار للتشخيص؛ لا تحذف عشوائياً. لا قتل عملية عامل فعلي أو نموذج حي أو PR؛ هذا اختبار تكامل التخزين والمنطق فقط، وليس قبولاً مستقلاً من F ولا اعتماداً إنتاجياً.
- الاستئناف: git pull origin feat/vhq-enterprise-ui؛ git fetch origin coord-v1/d-recovery؛ اضبط PGDATABASE=factory_test_db وVHQ_TEST_POSTGRES_RECOVERY=1 مع متغيرات PG السابقة؛ node --test vhq/postgres-recovery.live.test.mjs. بعد الاختبار أعد PGDATABASE=factory_db وأزل VHQ_TEST_POSTGRES_RECOVERY. النتائج معلقة. لا تفعّل الكتابة الأساسية ولا تدمج قبل مراجعة D وتحقق F. الخطوة التالية بعد الدليل: تكامل TaskSpec فعلي على نطاق مصرح به واختبار انقطاع عملية حقيقية.

## 17. نجاح اختبار تكامل D مع PostgreSQL — 2026-11-27
الدليل: مخرجات PowerShell من المالك على F:\AI-VHQ. المحاولة الأولى فشلت قبل الاتصال بسبب PGHOST غير معرف؛ أعيد ضبط متغيرات PG وكلمة المرور دون تغييرها. المحاولة التالية: node --test vhq/postgres-recovery.live.test.mjs؛ tests=1 pass=1 fail=0 skipped=0 cancelled=0، زمن الاختبار 1273.7313ms، الإجمالي 1471.8512ms. رسالة الدليل: D pinned lease recovery: expired attempt, stale result rejected, independent review accepted; isolated fixture cleaned.
يثبت الاختبار تكامل موصل الكتابة مع وظائف D المثبتة على PostgreSQL المعزول، وإعادة فتح pool، وانتهاء حجز بوقت اصطناعي، ورفض رمز قديم، ومنع self-review، وحفظ accepted وتنظيف fixture. لا يثبت قتل عامل حي أو تنفيذ نموذج أو PR/CI أو قبول F فعلي. نتائج اختبار التزامن الحي السابق مؤكدة لفظياً فقط؛ أعد توثيقها عند بوابة القبول. لا كتابة على factory_db ولا تعديل ملفات D.
نقطة الاستئناف: تصميم وتنفيذ مدخل TaskSpec مصرح من VHQ إلى المصنع في قاعدة اختبار معزولة، مع idempotency ورفض التعارض وتحقق repo/baseCommit/allowedPaths/testPlan/limits، واختبار إعادة إرسال التكليف. تنسيق المراجعة مع D قبل تفعيل writer في المصنع. لتجنب تكرار فقد env جهز مشغل PowerShell يضبط القيم غير الحساسة ويطلب كلمة المرور دون تخزينها. لا توسع UI أو محركات. أعد PGDATABASE=factory_db وأزل VHQ_TEST_POSTGRES_RECOVERY بعد الاختبار.

## 18. مدخل TaskSpec المقيد — 2026-11-27
- 8478599: vhq/task-intake.mjs، مدخل محلي موثوق يثبت سياسة المشغل (repo/baseCommit/exact allowedPaths/testPlanId/expiry/limits)، يرفض الحقول الزائدة ويستخدم role=dev وdeps=[]، ويستدعي enqueueSpec الأصلي داخل transact. لا HTTP ولا ترحيل registry ولا تفعيل writer أساسي. الطلب المكرر يرجع existing دون تكرار المهمة، لكن transact الحالي يزيد revision حتى في إعادة إرسال مطابقة؛ لا ادعاء idempotency لرقم الإصدار. تفويض fixture اصطناعي فقط وليس repo/commit حقيقي.
- abc737c: vhq/task-intake.test.mjs، اختبار رفض النطاق والتفويض المنتهي، واختبار حي معزول يستورد blobs D المثبتة، ثمانية طلبات متزامنة (created=1/existing=7)، رفض التعارض ورفض المسار غير المصرح دون تغيير snapshot، تنظيف fixture بعد النجاح. لم ترد نتائج الاختبارات بعد.
- a4b40ec: vhq/test-postgres.ps1، مشغل موحد read/write/recovery/intake يضبط الإعدادات غير الحساسة ويطلب كلمة المرور دون تخزينها ثم ينظف env في finally. نفذ من F:\AI-VHQ: git pull origin feat/vhq-enterprise-ui؛ git fetch origin coord-v1/d-recovery؛ powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\vhq\test-postgres.ps1 -Mode intake. Bypass يقتصر على العملية الجديدة؛ راجع الملف قبل التنفيذ. لا تعديل سياسة Windows العامة. لا اختبار حي بعد ولا قبول F أو D. الخطوة اللاحقة: اختيار repo/commit/testPlan حقيقي مصرح به وربط intake بالمقر ثم worker حقيقي؛ لا تفعيل قاعدة المصنع قبل التنسيق.

## 19. إصلاح تعارض JSONB في إعادة إرسال TaskSpec — 2026-11-27
الدليل من المالك: tests=2 pass=1 fail=1، رفض النطاق نجح؛ الاختبار الحي فشل conflicting spec في enqueueSpec عند Promise.all index 2. السبب المرجح من مراجعة الكود: D يقارن JSON.stringify للـspec، وJSONB يعيد ترتيب المفاتيح بما فيها limits. 9e42995: VHQ يتحقق من التطابق البنيوي بواسطة isDeepStrictEqual داخل المعاملة المقفلة، ويرفض اختلاف القيم أو وجود task دون spec أو spec دون task مطابق؛ يستدعي enqueueSpec للمهمة الجديدة فقط. 73f1ae7: اختبار regression لترتيب مفاتيح مختلف، تعارض goal/limits وغياب spec؛ الاختبار الحي يستخدم allSettled ويحافظ على baseline من المحاولة السابقة، يتحقق من عدم تغيير مهام/specs القديمة وينظف fixture الجديدة وحدها. قد تبقى fixture قديمة من الاختبار الفاشل؛ لم تُحذف. نتائج الإصلاح لم تُنفذ بعد. git pull origin feat/vhq-enterprise-ui ثم powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\vhq\test-postgres.ps1 -Mode intake؛ المتوقع 3 pass / 0 fail / 0 skipped. لا تفعيل كتابة المصنع. يلزم إبلاغ D بمشكلة JSON.stringify قبل أي مسار مباشر يتجاوز VHQ. التكرار ما زال يزيد revision رغم عدم إنشاء مهمة إضافية.

## 20. نجاح اختبار TaskSpec بعد إصلاح JSONB — 2026-11-27
الدليل من مخرجات PowerShell للمالك: tests=3 pass=3 fail=0 skipped=0 cancelled=0 duration_ms=1005.7661. رفض النطاق وانتهاء التفويض 3.2357ms؛ اختبار regression للمفاتيح المعاد ترتيبها والتعارض/orphan 4.0545ms؛ اختبار PostgreSQL الحي 794.172ms. رسالة الدليل: TaskSpec: one created, seven existing, conflict and unauthorized scope rejected; isolated fixture cleaned. نجح تسجيل مهمة واحدة من ثمانية طلبات متزامنة، ورفض التعارض والمسار غير المصرح دون تغيير snapshot، وتنظيف fixture الجديدة فقط. لا حذف للـbaseline القديم. لم يتغير مصنع D أو القاعدة الأساسية. زيادة revision عند replay ما زالت قائمة. لم يُنفذ عامل أو نموذج أو PR أو قبول F. الخطوة التالية: مراجعة D لمشكلة JSON.stringify، ثم وصل مدخل TaskSpec المقيد بواجهة المقر في بيئة اختبار، واختيار fixture repository/commit/testPlan حقيقي مصرح به؛ اختبار end-to-end قبل تفعيل writer الأساسي. لا توسع UI أو محركات، ولا ادعاء اعتماد إنتاجي.

## 21. ربط واجهة المقر بمدخل TaskSpec المعزول — 2026-11-27
- a523563: test-intake-runtime.mjs يثبت blobs D، يقيد الاتصال إلى factory_test_db وfactory_app، يستخدم TaskSpec ثابتاً اصطناعياً fixture/local وbaseCommit وهمياً، ويشارك pool للقراءة والكتابة. 7cda073: POST /api/test-intake بعد Bearer auth، opt-in، تأكيد صريح، معرف vhq-test UUID، هدف ثابت server-side، رفض الحقول الزائدة. 4b57a19: وضع VHQ_TEST_INTAKE_MODE=1 يرفض backend الإنتاجي ويغلق pool. e2f8395 و5421fed: زر يظهر فقط عند تفعيل الوضع، يعيد استخدام المعرف داخل جلسة الصفحة، يعرض disposition/state/database، ويحدث runtime مع وسم قاعدة اختبار. أضيف start-test-intake.ps1 لضبط البيئة وطلب كلمة المرور دون حفظ. لا تغيير للمدخل SQLite المعتاد، لا dispatch، ولا تعديل ملفات A–F.
- الاستئناف: أوقف المقر السابق، git pull origin feat/vhq-enterprise-ui؛ git fetch origin coord-v1/d-recovery؛ powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\\vhq\\start-test-intake.ps1. افتح localhost:8787، اتصل بالرمز، مكتب الرئيس التنفيذي، اضغط تسجيل تكليف اختبار في PostgreSQL ثم كرر بنفس الصفحة. المطلوب created ثم existing بنفس المعرف، وqueued في غرفة العمليات مع وسم factory_test_db. لا ترسل الرمز. قد توجد fixtures قديمة من اختبار فاشل؛ لا تحذفها عشوائياً. الزر يترك المهمة الاختبارية محفوظة قصداً؛ إعادة تحميل الصفحة تولد معرفاً جديداً. لم تُجر اختبارات HTTP أو browser أو تنفيذ محلي بعد. لا اعتماد حقيقي لمستودع/commit ولا تشغيل عامل، ولا تفعيل قاعدة أساسية. التنسيق مع D وF معلق.

## 22. إثبات تسجيل تكليف من واجهة المقر — 2026-11-27 14:11:45 Asia/Aden
أرسل المالك نص غرفة العمليات: قاعدة اختبار معزولة؛ queued=2، running=review=accepted=blocked=expired=unexpired=0. المهام intake-0fd16884-94ce-47c8-8dbb-899a308b3aa3 (fixture سابقة على الأرجح) وvhq-test-57cb603f-12df-446b-b8f9-37215cb84464 (تكليف واجهة المقر)، كلاهما queued. هذا دليل من المستخدم على ظهور التكليف الجديد في snapshot واجهة المقر المعزولة؛ لم ترفق استجابة created/existing للزر الثاني، ولا دليل تشغيل عامل. لا تحذف fixture السابقة ولا تدفعها إلى عامل حقيقي. التكليف الاصطناعي fixture/local ليس مستودعاً حقيقياً مصرحاً به. نقطة الاستئناف: مراجعة واجهات B/E/C/F الفعلية واختيار نطاق تجريبي حقيقي مصرح به مع baseCommit وخطة اختبار؛ تشغيل عامل معزول ومراجعة مستقلة، ثم تسليم GitHub. لا تفعيل قاعدة المصنع الأساسية قبل تنسيق D/F. لا توسع UI أو محركات.

## 23. أول مسار عامل حي على PostgreSQL — 2026-11-29
- فُحص coord/p3-delivery-failure-history-v1 عند 604d47df81a2c19261d275322196de1e560e4c53. يحوي B repairRepository وE createProjectRunner وtick وF verifyRepositoryArtifact وfixture clamp ذات سبعة اختبارات. executeLiveRepository الأصلي مربوط بـ Ollama؛ لم نغيره. 9b3692d: free-repository-generator.mjs يطبق Generate عبر OpenRouter :free مع تحقق الحساب/الكتالوج/صفر التكلفة، طلب توليد واحد، حدود، لا fallback مدفوع. 28f796b: run-real-pilot.mjs يستخدم checkout نظيفاً مثبتاً من نفس المستودع، factory_test_db فقط، مهمة واحدة جديدة مع تصفية المهام الاصطناعية السابقة، tick وB/E/F الأصليين، دليل generation وexit codes وhashes، حفظ artifact/evidence في PostgreSQL وملف result.json خارج checkout إذا ضبط الجذر كذلك. لا push ولا PR ولا اعتماد F البشري/المستقل الفعلي. تشغيل محلي لم يحدث بعد؛ لا دليل على توفر حصة النموذج أو Docker image أو توافق Windows/WSL. لا إعادة محاولة تلقائية عند فشل التوليد. قبل التنفيذ يلزم فحص host Linux/WSL، pg module، checkout مثبت، صورة Docker محلية digest، نموذج OpenRouter مجاني متاح، ومجلد أدلة خارج checkout. لا ترفع المفاتيح أو ملفات الأدلة الخام. الميزانية صفر. لا تغيير للقاعدة الأساسية أو ملفات A–F. راجع scope isolation وبيئة التشغيل قبل أول تجربة، ولا تعتبر accepted تسليماً GitHub.

## 23. تشغيل عامل حقيقي تجريبي B/D/E — 2026-11-29
- ec45fec: vhq/worker-pilot.mjs. يثبت blobs B/D/E الأصلية من فروعها دون دمج أو تعديل، ينشئ مستودع Git محلي مؤقت بخلل جمع اصطناعي واختبار موثوق، يسجل TaskSpec في factory_test_db بحساب factory_app، ويحجز المهمة الجديدة فقط عبر D دون استهلاك المهام القديمة. B repairRepository + E stageProject/createProjectRunner مع resourceApi D، Docker digest محلي node:22-alpine دون pull، baseline red ثم candidate green، حفظ fingerprints وartifact وحالة review عبر D. نموذج OpenRouter :free صريح، account/catalog وzero pricing، no fallback، طلب واحد فقط، محتوى عام ثابت، قبول grammar ضيقة وusage.cost=0. لا Ollama ولا دفع. عند الخطأ failExecution أو reconciliation؛ لا إعادة تلقائية. لا F مستقل ولا C ولا PR؛ fixture محلي وليس إصلاح مشروع حقيقي. لم ينفذ الاختبار أو يفحص syntax على جهاز المالك بعد؛ Windows Git/Docker mount وتوفر image digest وحصة النموذج غير مثبتة. لا تفعيل كتابة factory_db. قبل التشغيل git pull origin feat/vhq-enterprise-ui وgit fetch origin coord-v1/b-worker coord-v1/d-recovery coord-v1/e-runtime. اضبط PGHOST=127.0.0.1 PGPORT=55432 PGUSER=factory_app PGDATABASE=factory_test_db PGPASSWORD من Read-Host، OPENROUTER_API_KEY من Read-Host، VHQ_RUN_WORKER_PILOT=1 وVHQ_WORKER_MODEL بمعرف مجاني متاح في حساب المالك. node --check vhq/worker-pilot.mjs ثم node vhq/worker-pilot.mjs مرة واحدة. المتوقع CLAIMED ثم PHASE baseline 1 ثم PHASE candidate-1 0 ثم REVIEW. لا تشارك الأسرار. راجع الحالة قبل إعادة المحاولة. الخطوة التالية بعد الدليل: تحقق F من artifact وبيئة مستقلة ثم تنسيق C لتسليم على مستودع مصرح به.

## 24. نجاح أول تشغيل عامل بنموذج حي — 2026-11-29
دليل المالك من PowerShell F:\AI-VHQ: node vhq/worker-pilot.mjs؛ CLAIMED worker-pilot-02864fcb-bf71-429b-8a67-75e37d640a2d running bc0c3e51-5ce3-47a8-a18a-0d5a55d0d9f2؛ PHASE baseline 1؛ PHASE candidate-1 0؛ REVIEW worker-pilot-02864fcb-bf71-429b-8a67-75e37d640a2d cost USD 0; independent F and GitHub delivery pending. يثبت مسار B/D/E مع PostgreSQL المعزول ونموذج OpenRouter حي واختبار Docker أحمر/أخضر على fixture محلي اصطناعي. لا ادعاء بإصلاح مشروع حقيقي أو قبول F أو تسليم C. معرف النموذج والبصمة الرقمية للـartifact وimageDigest وgenerationId محفوظة في سجل evidence حسب الكود؛ لم تُرفق القيم الفعلية بعد. لا إعادة تشغيل المهمة الناجحة. عائق مهم: worker-pilot يحذف المستودع المؤقت في finally، لذا يلزم تصميم حفظ base fixture القابل للتحقق أو إعادة بناء Git tree مع بيانات commit المطابقة قبل تحقق F من artifact؛ لا تدّع إمكانية استعادة commit الأصلي دون دليل. نقطة الاستئناف: استخراج أدلة منقحة للقراءة فقط من factory_test_db، فحص عقد F، معالجة حفظ baseline ثم قبول مستقل وتسليم C في نطاق مصرح، بلا كتابة على factory_db أو دمج أو إنفاق.

## 25. مراجعة النتيجة الأولى دون إعادة استدعاء النموذج
- 91a54c9: vhq/review-first-pilot.mjs يقرأ فقط factory_test_db بحساب التطبيق وجلسة read-only، يثبت task/attempt المحددين، يفحص هوية artifact وبصمته وبصمة patch وjournal وevidence والتكلفة والصورة، يعيد بناء ملفات fixture المعروفة في Git مؤقت، يتحقق من مسار add.mjs وcandidateTree المطابق، ويشغل ستة assertions جديدة داخل Docker المثبت دون شبكة أو mount أو pull. لا يغير حالة المهمة ولا يستدعي نموذجاً. النتيجة عند النجاح partial-evidence-only، وليس قرار F. نسخة commit الأصلية حذفت؛ عقد F verifyRepositoryArtifact يطلب checkout دقيقاً لها وسجل TAP مستقل، ولا يجوز ادعاء تحقق الشرط. لا تسليم C للمستودع الاصطناعي fixture/local. نتائج المراجعة لم تنفذ بعد. تشغيل من F:\AI-VHQ بعد git pull origin feat/vhq-enterprise-ui، ضبط PGHOST/PGPORT/PGUSER/PGDATABASE=factory_test_db وPGPASSWORD، ثم node vhq/review-first-pilot.mjs. لا حاجة إلى مفتاح النموذج. المرحلة اللاحقة: حفظ Git baseline وartifact/logs بصورة دائمة قبل أي تشغيل جديد، والتنسيق مع F/C على مستودع تجريبي مصرح. لا دمج ولا كتابة على factory_db.

## 26. نجاح إعادة التحقق المستقلة الجزئية — 2026-11-29
دليل PowerShell من المالك: task worker-pilot-02864fcb-bf71-429b-8a67-75e37d640a2d، attempt bc0c3e51-5ce3-47a8-a18a-0d5a55d0d9f2؛ model nvidia/nemotron-3.5-lightning:free، generation gen-1795973791-ee1wpKY5tq7R2Wv0ahqT، cost 0؛ image sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a؛ originalBaseCommit 146bd283bae0be1aa6084a54d0d3f8b5aa2c1c66؛ reconstructedBaseTree 1e6b5e01b89a3a981b86af4155c59b1f5fe1d5c7؛ candidateTree 8d31987595b721e046a43987744b1f634eeb0887؛ patchSha256 282b26aae12d65b3f08734408ce88cd56afbce57b63ce4e767ae861bc74f49d1؛ artifactSha256 97583536241b780e719ec8bfd820efd6a1a542c7fa08b719695e3089264dea58. baseline red (AssertionError -5 !== 11 متوقع)، candidate green، 6 independent assertions. verdict partial-evidence-only. لم تغير حالة review. لا قبول F أو تسليم C. يلزم حفظ baseline Git bundle دائم قبل dispatch مع تحقق exact commit، وحفظ logs وartifact، ثم إجراء قبول F على نطاق مصرح. لا إعادة استدعاء النموذج للمهمة الحالية.
