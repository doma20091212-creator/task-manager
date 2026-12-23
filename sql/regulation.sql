-- ═══════════════════ اللائحة الداخلية والإقرارات + طلبات الإذن + عهدة اللاب توب والفيزا ═══════════════════
--   • اللائحة 8 صفحات، وكل صفحة ليها موافقة بوقتها، وبعدهم التوقيع النهائي. وكل إقرار بيتوقّع لوحده. «اطلعت ووافقت» = توقيع إلكتروني.
--   • أي موظف غير المدير العام مش هيقدر يحفظ أي شغل غير لما يوقّع المستندات المطلوبة منه. إقرار اللاب توب والفيزا بيتطلبوا من اللي استلم بس.
--   • النسخة المنشورة والتوقيع مابيتعدّلوش. التعديل = نسخة جديدة، ولو التعديل جوهري الموظفين بيوافقوا من جديد.
--   • طلب الإذن (تأخير / غياب / انصراف مبكر) مابيتحسبش حضور. الموافقة على الغياب بتسجّل اليوم «إجازة» في الحضور.
--   • رقم الفيزا الكامل والرقم السري مابيتكتبوش هنا: آخر أربع أرقام بس.
-- شغّل الملف كله مرة واحدة في Supabase → SQL Editor بعد att-required.sql. آمن لو اتشغّل أكتر من مرة، ومش بيغيّر أي بيانات قديمة.
-- بيشتغل فوراً. إيقاف القفل وتشغيله: الموارد البشرية ← اللائحة والإقرارات (للمدير العام).

create table if not exists public.reg_docs (
  id           bigint generated always as identity primary key,
  code         text not null check (code in ('reg', 'secrecy', 'laptop', 'supplies', 'accounts', 'care', 'visa')),
  no           int  not null,
  title        text not null,
  version      int  not null,
  major        boolean not null default true,      -- تعديل جوهري = موافقة جديدة من الكل
  effective    date,
  pages        jsonb not null,                     -- [{"t": عنوان الصفحة, "md": النص}]
  published_by text,
  published_at timestamptz not null default now(),
  unique (code, version)
);
create table if not exists public.reg_pages (
  user_id text not null,
  doc_id  bigint not null references public.reg_docs(id),
  page    int not null,
  at      timestamptz not null default now(),
  primary key (user_id, doc_id, page)
);
-- العهد: لاب توب أو فيزا
create table if not exists public.reg_items (
  id          bigint generated always as identity primary key,
  kind        text not null check (kind in ('laptop', 'visa')),
  user_id     text not null,
  info        jsonb not null,
  given_by    text not null,
  given_at    timestamptz not null default now(),
  due_at      timestamptz,
  returned_at timestamptz,
  return_note text
);
create index if not exists reg_items_user_idx on public.reg_items (user_id, kind);
create table if not exists public.reg_receipts (
  id      bigint generated always as identity primary key,
  item_id bigint not null references public.reg_items(id),
  amount  numeric not null check (amount > 0),
  note    text,
  name    text not null,
  type    text not null,
  data    bytea not null,
  by_user text not null,
  at      timestamptz not null default now()
);
create index if not exists reg_receipts_item_idx on public.reg_receipts (item_id);
create table if not exists public.reg_signs (
  id         bigint generated always as identity primary key,       -- رقم التوقيع
  user_id    text not null,
  user_name  text not null,
  user_role  text,
  user_email text,
  doc_id     bigint not null references public.reg_docs(id),
  code       text not null,
  version    int not null,
  item_id    bigint references public.reg_items(id),
  at         timestamptz not null default now()
);
create unique index if not exists reg_signs_once on public.reg_signs (user_id, doc_id, coalesce(item_id, 0));
create table if not exists public.perm_requests (
  id         bigint generated always as identity primary key,
  user_id    text not null,
  kind       text not null check (kind in ('late', 'absent', 'early')),
  day        date not null,
  day_to     date not null,
  at_time    time,                                   -- هيوصل الساعة / هيمشي الساعة
  reason     text not null,
  file_name  text,
  file_type  text,
  file_data  bytea,
  no_punch   boolean not null default false,         -- اتقدّم من غير تسجيل حضور في اليوم ده
  status     text not null default 'wait' check (status in ('wait', 'ok', 'no', 'cancel')),
  created_at timestamptz not null default now(),
  decided_by text,
  decided_at timestamptz,
  decision_note text
);
create index if not exists perm_requests_user_idx on public.perm_requests (user_id, day);
create table if not exists public.perm_quota (user_id text primary key, days int not null check (days between 0 and 60));

insert into public.hr_settings(key, value)
select 'reg_required', '{"on":true}'::jsonb where not exists (select 1 from public.hr_settings where key = 'reg_required');

-- ───── النصوص المعتمدة: النسخة 1 ─────
insert into public.reg_docs(code, no, title, version, major, effective, pages, published_by)
select 'reg', 1, 'اللائحة الداخلية لتنظيم العمل', 1, true, date '2027-01-01', jsonb_build_array(
  jsonb_build_object('t', 'أحكام عامة والتعيين', 'md', $t$مكتب حمادة أحمد علي للمحاسبة والمراجعة والضرائب، ويُشار إليه فيما يلي بـ «المكتب».

### الباب الأول: أحكام عامة

**مادة 1.** تسري هذه اللائحة على جميع العاملين بالمكتب، وعلى المتدربين والطلبة فيما لا يتعارض مع اتفاق التدريب المبرم معهم.

**مادة 2.** تُعد هذه اللائحة مكمّلة لعقد العمل أو اتفاق التدريب. ويُطبق قانون العمل رقم 14 لسنة 2025 فيما لم يرد به نص، ولا يُعمل بأي حكم فيها ينتقص من حق قرره القانون.

**مادة 3.** يلتزم كل عامل بالاطلاع على اللائحة وإقرار الموافقة عليها قبل مباشرة العمل على برنامج المكتب.

### الباب الثاني: التعيين والتدريب

**مادة 4.** لا يُباشر العامل عمله إلا بعد استيفاء مسوغات التعيين المقررة وتوقيع العقد والإقرارات الملحقة بهذه اللائحة.

**مادة 5.** لا تزيد فترة الاختبار على ثلاثة أشهر، ولا يجوز وضع العامل تحت الاختبار أكثر من مرة واحدة.

**مادة 6.** يكون التدريب باتفاق مكتوب يحدد مدته ومراحله ومواعيد الحضور ومكافأة التدريب. ويجوز لأي من الطرفين إنهاؤه بإخطار الطرف الآخر قبل ثلاثة أيام على الأقل.

**مادة 7.** يكون انتقال المتدرب إلى وظيفة بالمكتب بقرار من المدير العام بعد تقييم أدائه، وبموجب عقد عمل جديد.$t$),
  jsonb_build_object('t', 'الحضور والانصراف', 'md', $t$### الباب الثالث: الحضور والانصراف

**مادة 8. مواعيد العمل.** أيام العمل من السبت إلى الخميس، من العاشرة صباحاً إلى السادسة مساءً، تتخللها فترات راحة مجموعها ساعة. ويوم الجمعة راحة أسبوعية. وتُحدد مواعيد الطلبة والمتدربين في اتفاق التدريب.

**مادة 9. تسجيل الحضور والانصراف.**

- يُسجل العامل حضوره فور وصوله، وانصرافه عند مغادرته، من حسابه الشخصي على برنامج المكتب.
- لا يُتاح العمل على المهام قبل تسجيل الحضور، ولا بعد تسجيل الانصراف.
- يُحظر التسجيل نيابة عن الغير أو تكليف الغير به.
- من نسي التسجيل أو تعذر عليه يُبلغ الإدارة عبر برنامج المكتب في اليوم ذاته، ولا يُعدل السجل إلا المختص بذلك مع إثبات السبب.

**مادة 10. التأخير.** يُسمح بالتأخر حتى خمس عشرة دقيقة من بداية الدوام. وما زاد على ذلك يُعد تأخيراً، ويُحسب من بداية الدوام، ويؤثر في تقييم اليوم، ويُطبق عليه جدول الجزاءات ما لم يكن بإذن أو عذر مقبول.

**مادة 11. إذن التأخير والانصراف المبكر.**

- يُطلب الإذن عبر برنامج المكتب قبل موعده، ولا يُعد سارياً إلا بعد موافقة الإدارة.
- للعامل أن يدخل إلى البرنامج بغرض تقديم طلب إذن تأخير أو غياب دون تسجيل حضوره. ولا يُعد هذا الدخول حضوراً، ولا يُتاح من خلاله العمل على المهام.
- تصدر الموافقة أو الرفض إلكترونياً على البرنامج مع إثبات اسم من أصدرها وتاريخها وساعتها. ولا يُعتد بأي إذن شفهي أو ورقي أو مرسل عبر تطبيقات المراسلة.
- الحد الأقصى إذنان في الشهر، لا يتجاوز كل منهما ساعتين.
- الانصراف قبل السادسة مساءً دون إذن مخالفة تخضع لجدول الجزاءات.

**مادة 12. المأموريات الخارجية.** تكون بتكليف مسبق من خلال المهام على برنامج المكتب. ويُسجل العامل حضوره في مقر الجهة، ثم وصوله إلى المكتب إن عاد إليه، ويُثبت نتيجة المأمورية على المهمة، ويُقدم مستندات المصروفات كاملة على برنامج المكتب.

- يُسجل حضور المأمورية عند الوصول الفعلي إلى مقر الجهة، ولا يجوز تسجيله قبل الوصول أو أثناء الطريق.
- موعد الوصول إلى مقر الجهة هو العاشرة صباحاً، وما بعدها يُعد تأخيراً يؤثر في تقييم اليوم، ويُطبق عليه جدول الجزاءات، ما لم يكن بإذن.
- يلتزم العامل بتحضير مستندات المأمورية وتصويرها في المكتب قبل موعدها بيوم على الأقل.

**مادة 13. سجل الساعات والعمل الإضافي.** يُسجل العامل ما أنجزه في سجل الساعات في موعده، ولا يجوز إثبات عمل لم يُنجز. ولا يكون العمل الإضافي إلا بتكليف من الإدارة، ويُحسب أجره وفقاً للقانون.$t$),
  jsonb_build_object('t', 'الأجور والمكافآت والتقييم', 'md', $t$### الباب الرابع: الأجور والمكافآت وربطها بالتقييم

**مادة 14. الأجر.** يُحدد الراتب الأساسي للموظف في عقد العمل، وتُحدد مكافأة المتدرب في اتفاق التدريب. ويُصرف الأجر مرة كل شهر بموجب كشف معتمد من المدير العام، وتُستحق العلاوة السنوية للموظف وفقاً للقانون. وبيانات الأجور سرية، ولا يجوز تداولها لغير المختص.

**مادة 15. التقييم اليومي.** يُقيَّم العامل من مئة نقطة عن كل يوم عمل، وفقاً للعناصر الآتية:

| العنصر | الوزن | أساس القياس |
| --- | --- | --- |
| الإنجاز | 25% | المهام المنجزة بحسب وزن كل إجراء والالتزام بموعدها |
| الجودة | 25% | تقييم المدير العام، ويُخصم منه عن كل إعادة من المراجعة |
| الحضور والانصراف | 10% | الالتزام بالمواعيد، والغياب المسجل دون إذن يساوي صفراً |
| المهام الموكلة | 40% | حجم العمل المسند مقارنة بأعلى محاسب في اليوم |

ولا تدخل أيام الإجازات والغياب بإذن والعطلات الرسمية في التقييم. وإذا لم تتوافر بيانات أحد العناصر في يوم ما، وُزع وزنه على باقي العناصر.

**مادة 16. مكافأة الإجراء.** تُحدد لكل إجراء قيمة مكافأة، وتُستحق بعد إنجازه واعتماده نهائياً، وفق المعادلة: **المستحق = قيمة المكافأة × نسبة الجودة**. ويُقسم المستحق بين المحاسب والمراجع بالنسبة المحددة على المهمة.

**مادة 17. مكافأة التقييم الشهري.** يُحدد المدير العام قيمتها، ويُصرف منها بحسب متوسط التقييم العام للمحاسب خلال الشهر:

| متوسط التقييم الشهري | الدرجة | نسبة الصرف |
| --- | --- | --- |
| 90% فأكثر | ممتاز | 100% |
| من 80% إلى أقل من 90% | جيد جداً | 75% |
| من 70% إلى أقل من 80% | جيد | 50% |
| من 60% إلى أقل من 70% | مقبول | 25% |
| أقل من 60% | دون المستوى | لا تُصرف |

ويُشترط لاستحقاقها ألا تقل أيام التقييم في الشهر عن خمسة عشر يوماً.

**مادة 18. محاسب الشهر واعتماد المكافآت.** يُمنح أعلى العاملين نقاطاً في الشهر لقب «محاسب الشهر»، وعند التساوي تُقدم الجودة، ويجوز للمدير العام منحه مكافأة إضافية. ولا تُصرف أي مكافأة إلا بعد اعتمادها من المدير العام، وتُدرج في كشف مرتب الشهر. وللمحاسب أن يطلب مراجعة تقييمه خلال سبعة أيام من نهاية الشهر.$t$),
  jsonb_build_object('t', 'الإجازات والغياب', 'md', $t$### الباب الخامس: الإجازات والغياب

**مادة 19. الإجازة السنوية.** خمسة عشر يوماً في السنة الأولى، وواحد وعشرون يوماً من السنة الثانية، وثلاثون يوماً لمن أمضى عشر سنوات في المكتب أو تجاوز سن الخمسين. ويُقدم طلبها عبر برنامج المكتب قبل موعدها بثلاثة أيام عمل على الأقل، وتُراعي الإدارة في تحديد مواعيدها مواسم الإقرارات الضريبية.

**مادة 20. الإجازة العارضة والمرضية.** الإجازة العارضة لا تجاوز سبعة أيام في السنة، وبحد أقصى يومان في المرة الواحدة، وتُحتسب من الإجازة السنوية. وتثبت الإجازة المرضية بشهادة من الجهة الطبية المختصة، ويُخطر المحاسب الإدارة عبر برنامج المكتب في يوم المرض ذاته.

**مادة 21. الغياب بإذن.** هو الغياب الذي وافقت عليه الإدارة عبر برنامج المكتب قبل وقوعه، أو قبلت عذره بعده. وتسري عليه الأحكام الآتية:

- يُحتسب من رصيد الإجازات، فإن نفد الرصيد كان اليوم بدون أجر.
- لا يُوقع عنه جزاء، ولا يدخل في التقييم.
- في الظروف الطارئة يُقدم العامل طلب الإذن عبر برنامج المكتب قبل العاشرة صباحاً من اليوم ذاته، ويُقدم ما يثبت عذره خلال يومين من عودته.

**مادة 22. الغياب بدون إذن.** هو الغياب دون موافقة سابقة أو عذر تقبله الإدارة، أو الذي لم يُبلغ عنه العامل في موعده. وتترتب عليه الآثار الآتية:

- لا يُستحق أجر يوم الغياب.
- يُطبق جدول الجزاءات.
- يُحتسب عنصر الحضور في تقييم ذلك اليوم صفراً، وينعكس ذلك على مكافأة التقييم الشهري.

**مادة 23. الغياب المتكرر والممتد.** إذا جاوز الغياب بدون مبرر عشرة أيام متتالية، أو عشرين يوماً متقطعة خلال السنة، اتُخذت إجراءات إنهاء الخدمة المقررة قانوناً، بعد إنذار العامل بخطاب موصى عليه.

**مادة 24. تسليم العمل وملخص أحكام الغياب.** يُسلم العامل مهامه المفتوحة إلى من تحدده الإدارة قبل بدء إجازته. وتُلخص أحكام الغياب فيما يلي:

| الحالة | الأجر | رصيد الإجازات | الجزاء | التقييم |
| --- | --- | --- | --- | --- |
| غياب بإذن مع وجود رصيد | مدفوع | يُخصم يوم | لا يوجد | لا يُحتسب اليوم |
| غياب بإذن بعد نفاد الرصيد | غير مدفوع | لا يوجد رصيد | لا يوجد | لا يُحتسب اليوم |
| غياب بدون إذن | غير مدفوع | لا يُخصم منه | وفق جدول الجزاءات | عنصر الحضور صفر |
| إجازة مرضية معتمدة | وفق القانون | لا يُخصم منه | لا يوجد | لا يُحتسب اليوم |$t$),
  jsonb_build_object('t', 'واجبات العمل المهني', 'md', $t$### الباب السادس: واجبات العمل المهني

**مادة 25.** يلتزم العامل بما يلي:

- أداء العمل بنفسه بدقة وأمانة، ووفقاً لدليل الإجراءات المعتمد بالمكتب.
- بذل العناية المهنية اللازمة في كل ما يُكلف به، بما يشمل فحص المستندات والتحقق من صحة البيانات ومراجعة العمل قبل تسليمه.
- مراعاة المواعيد القانونية لتقديم الإقرارات والطعون والمستندات، وإبلاغ رئيسه فوراً بأي موعد معرض للفوات.
- عدم تقديم أي إقرار أو مستند إلى جهة رسمية قبل اعتماده من المسؤول المختص.
- تحديث حالة المهام على البرنامج أولاً بأول وإرفاق ما يثبت التنفيذ.
- الإبلاغ عن الخطأ فور اكتشافه وعدم إخفائه.
- التعامل مع الممولين والزملاء والجهات الرسمية باحترام ولياقة.

**مادة 26.** يُحظر على العامل ما يلي:

- مزاولة عمل محاسبي أو ضريبي لحسابه أو لحساب الغير ينافس نشاط المكتب، أو التعاقد المباشر مع أحد ممولي المكتب.
- قبول هدايا أو مبالغ من الممولين أو الاقتراض منهم دون موافقة إلكترونية من المدير العام على برنامج المكتب.
- تحصيل أي مبلغ باسم المكتب دون تكليف ودون إصدار إيصال معتمد.
- الاحتفاظ لنفسه بأصل أو صورة من مستندات العمل.
- التوقيع باسم المكتب أو استعمال أختامه دون تفويض.
- إهدار وقت العمل في أغراض شخصية، أو الانشغال أثناءه بما لا يتصل بالمهام المكلف بها.
- استخدام إنترنت المكتب في أغراض شخصية، ومنها مشاهدة المقاطع وتحميل الملفات وتصفح مواقع التواصل، لكون باقة الإنترنت محدودة ومخصصة للعمل، ولما يترتب على ذلك من أثر سلبي على سير العمل بالمكتب.$t$),
  jsonb_build_object('t', 'السرية والعهد', 'md', $t$### الباب السابع: السرية وأمن المعلومات

**مادة 27.** جميع بيانات الممولين ومستنداتهم وأرقامهم ومراكزهم المالية والضريبية سرية، ويستمر الالتزام بسريتها بعد انتهاء العلاقة بالمكتب.

**مادة 28.** لا يجوز إرسال بيانات الممولين إلى بريد أو تطبيق أو جهاز شخصي، أو رفعها على خدمة خارجية لم يعتمدها المكتب.

**مادة 29.** حساب العامل على أنظمة المكتب شخصي، ولا يجوز إفشاء كلمة المرور أو استعمال حساب الغير. ولا تُستخدم بيانات الدخول الخاصة بالممولين إلا في المهمة المكلف بها.

**مادة 30.** يُبلغ العامل الإدارة فوراً عند فقد جهاز أو مستند، أو عند الاشتباه في تسرب بيانات أو كلمة مرور.

### الباب الثامن: العهد وممتلكات المكتب

**مادة 31.** تُسلم الأجهزة والعهد بموجب إقرار استلام، ويُستعمل الحاسب المحمول داخل مقر المكتب فقط، ولا يجوز إخراجه إلا بإذن إلكتروني من المدير العام على برنامج المكتب.

**مادة 32.** تُستعمل مستلزمات المكتب لأغراض العمل فقط.

**مادة 33.** تُسوى العهدة النقدية بمستندات مؤيدة في الموعد الذي تحدده الإدارة، ولا يجوز استعمالها في غير الغرض المخصصة له.

وتسري على الصرف من العهدة الأحكام الآتية:

- يكون الصرف على الانتقالات في حدود تكلفة المواصلات العادية، ولا يجوز تجاوز المعتاد.
- لا يُعتمد أي مصروف يخرج عن الحدود المعتادة، ويتحمل العامل قيمته.
- لا يُعتمد مصروف تصوير المستندات إذا كان سببه إهمال العامل في تصويرها وتحضيرها قبل المأمورية بيوم.

وتسري على بطاقة السداد البنكية (الفيزا) المسلمة إلى العامل الأحكام الآتية:

- تُسلم البطاقة وتُرد بتسجيل إلكتروني على برنامج المكتب، يُحدد فيه الغرض والحد الأقصى للسداد وموعد الرد.
- تُستخدم في السداد المكلف به فقط، ويُحظر استخدامها في غرض شخصي أو السحب النقدي بها دون إذن.
- يُرفق إيصال كل عملية على البرنامج في يوم السداد ذاته.
- يُحظر تصوير البطاقة أو حفظ بياناتها على موقع أو تطبيق أو جهاز، أو إفشاء رقمها السري.

**مادة 34.** يتحمل العامل قيمة ما يُفقد أو يتلف بخطئه من عهدته بعد التحقيق معه وإخطاره، وفي الحدود التي يقررها القانون.$t$),
  jsonb_build_object('t', 'التحقيق والجزاءات وانتهاء العلاقة', 'md', $t$### الباب التاسع: التحقيق والجزاءات

**مادة 35.** لا يُوقع جزاء إلا بعد إبلاغ العامل بالمخالفة كتابةً عبر برنامج المكتب وسماع أقواله وإثباتها في محضر، ويتولى التحقيق المدير العام أو من يكلفه. ويجوز أن يكون التحقيق شفهياً في المخالفات التي لا يتجاوز جزاؤها الإنذار أو خصم أجر يوم واحد.

**مادة 36.** يبدأ التحقيق خلال سبعة أيام من اكتشاف المخالفة، ولا يُوقع جزاء بعد مضي ثلاثين يوماً من انتهائه.

**مادة 37.** لا يُوقع أكثر من جزاء واحد عن المخالفة الواحدة، ولا يزيد مجموع الخصم التأديبي على أجر خمسة أيام في الشهر الواحد.

**مادة 38.** للعامل أن يتظلم إلى المدير العام خلال سبعة أيام من إبلاغه بالجزاء، دون إخلال بحقه في اللجوء إلى الجهات المختصة.

**مادة 39.** لا يكون الفصل إلا في حالات الخطأ الجسيم، وبالإجراءات التي يحددها القانون.

### الباب العاشر: انتهاء العلاقة

**مادة 40.** تُقدم الاستقالة كتابة، ويُراعى فيها الإخطار والاعتماد المقرران قانوناً.

**مادة 41.** يُسلم العامل قبل مغادرته ما بعهدته من أجهزة ومستندات ومبالغ ومهام، ويُحرر بذلك محضر إخلاء طرف، ويُوقف حسابه على أنظمة المكتب.

**مادة 42.** تُصرف مستحقات العامل خلال سبعة أيام من تاريخ مطالبته بها.

### الباب الحادي عشر: النفاذ والتعديل

**مادة 43.** يُعمل بهذه اللائحة اعتباراً من الأول من يناير 2027، بعد استيفاء ما يتطلبه القانون من إجراءات. ولا تسري أحكامها، ولا أي قرار يصدر استناداً إليها، بأثر رجعي على ما سبق هذا التاريخ من وقائع أو تقييمات أو مستحقات. وتسري على من يلتحق بالعمل بعد هذا التاريخ من تاريخ انضمامه إلى المكتب. ويُنشر كل تعديل برقم نسخة وتاريخ، ويُعرض التعديل الجوهري على العاملين للاطلاع والموافقة من جديد.$t$),
  jsonb_build_object('t', 'جدول المخالفات والجزاءات', 'md', $t$### جدول المخالفات والجزاءات

يُحسب الخصم من الأجر الأساسي، ويُحتسب التكرار خلال ستة أشهر من تاريخ المخالفة السابقة.

| المخالفة | المرة الأولى | المرة الثانية | المرة الثالثة | المرة الرابعة |
| --- | --- | --- | --- | --- |
| التأخر أكثر من 15 دقيقة وحتى ساعة دون عذر | إنذار | ربع يوم | نصف يوم | يوم |
| التأخر أكثر من ساعة دون عذر | ربع يوم | نصف يوم | يوم | يومان |
| الانصراف قبل الموعد دون إذن | إنذار إلكتروني | ربع يوم | نصف يوم | يوم |
| الغياب دون إذن أو عذر مقبول | إنذار | نصف يوم | يوم | يومان |
| عدم تسجيل الأعمال في سجل الساعات | إنذار | ربع يوم | نصف يوم | يوم |
| إثبات عمل لم يُنجز أو التسجيل نيابة عن الغير | يوم | يومان | ثلاثة أيام | تحقيق وقرار من المدير العام |
| استعمال مستلزمات المكتب لغرض شخصي | إنذار إلكتروني | نصف يوم | يوم | يومان |
| إخراج جهاز من المكتب دون إذن حتى لو في غرض العمل | يوم | يومان | ثلاثة أيام | تحقيق وقرار من المدير العام |
| تقديم إقرار أو مستند دون اعتماد | إنذار إلكتروني | يوم | يومان | ثلاثة أيام |
| التسبب بالإهمال في فوات موعد قانوني | يوم | يومان | ثلاثة أيام | تحقيق وقرار من المدير العام |
| إفشاء كلمة مرور أو استعمال حساب الغير | يوم | يومان | ثلاثة أيام | تحقيق وقرار من المدير العام |
| إفشاء بيانات الممولين | ثلاثة أيام | تحقيق وقرار من المدير العام | — | — |
| عدم تسجيل الحضور أو الانصراف دون إبلاغ الإدارة | إنذار إلكتروني | ربع يوم | نصف يوم | يوم |

لا يُعد الحرمان من أجر يوم الغياب جزاءً، ويُطبق الجزاء المبين بالجدول مستقلاً عنه.$t$))
, 'المدير العام' where not exists (select 1 from public.reg_docs where code = 'reg');

insert into public.reg_docs(code, no, title, version, major, effective, pages, published_by)
select 'secrecy', 2, 'إقرار سرية بيانات الممولين', 1, true, null, jsonb_build_array(
  jsonb_build_object('t', 'سرية بيانات الممولين', 'md', $t$أقر أنا الموقّع أدناه بأن جميع ما أطلع عليه بحكم عملي من بيانات الممولين ومستنداتهم وحساباتهم ومواقفهم الضريبية وبيانات الدخول الخاصة بهم سري، وأتعهد بما يلي:

1. عدم إفشاء هذه البيانات أو مناقشتها مع أي شخص غير مختص، داخل المكتب أو خارجه.
2. عدم نسخها أو تصويرها أو إرسالها إلى بريد أو تطبيق أو جهاز شخصي.
3. استخدامها في حدود المهمة المكلف بها فقط.
4. إبلاغ الإدارة فوراً عند فقد أي مستند أو الاشتباه في تسرب أي بيان.
5. تسليم كل ما لدي من مستندات وبيانات عند انتهاء علاقتي بالمكتب، وعدم الاحتفاظ بأي نسخة منها.

ويستمر هذا الالتزام بعد انتهاء علاقتي بالمكتب، وأتحمل المسؤولية القانونية عن الإخلال به.$t$))
, 'المدير العام' where not exists (select 1 from public.reg_docs where code = 'secrecy');

insert into public.reg_docs(code, no, title, version, major, effective, pages, published_by)
select 'laptop', 3, 'إقرار استلام حاسب محمول للاستخدام داخل المكتب', 1, true, null, jsonb_build_array(
  jsonb_build_object('t', 'استلام حاسب محمول', 'md', $t$أقر أنا الموقّع أدناه بأنني استلمت من المكتب الجهاز المبين فيما يلي على سبيل العهدة:

{{item}}

وأتعهد بما يلي:

1. استعمال الجهاز داخل مقر المكتب ولأغراض العمل فقط، وعدم إخراجه إلا بإذن إلكتروني من المدير العام على برنامج المكتب.
2. المحافظة عليه، وعدم تسليمه أو إعارته للغير.
3. عدم تثبيت برامج غير معتمدة، أو حفظ ملفات شخصية عليه، أو نقل ملفات العمل منه.
4. إبلاغ الإدارة فوراً عن أي عطل أو تلف أو فقد.
5. رد الجهاز وملحقاته عند الطلب أو عند انتهاء علاقتي بالمكتب، بالحالة التي استلمته بها مع مراعاة الاستهلاك العادي.

وأتحمل قيمة ما يُفقد أو يتلف بخطئي بعد التحقيق وفي الحدود التي يقررها القانون.$t$))
, 'المدير العام' where not exists (select 1 from public.reg_docs where code = 'laptop');

insert into public.reg_docs(code, no, title, version, major, effective, pages, published_by)
select 'supplies', 4, 'إقرار استعمال مستلزمات المكتب لأغراض العمل فقط', 1, true, null, jsonb_build_array(
  jsonb_build_object('t', 'استعمال مستلزمات المكتب', 'md', $t$أقر أنا الموقّع أدناه بأن مستلزمات المكتب، ومنها الطابعات وماكينات التصوير والأوراق والأدوات المكتبية والهاتف والإنترنت والمطبوعات والأختام، مملوكة للمكتب ومخصصة لأغراض العمل، وأتعهد بما يلي:

1. عدم استعمالها لأغراض شخصية أو لحساب الغير.
2. عدم إخراجها من المكتب دون إذن.
3. ترشيد استهلاكها والمحافظة عليها، والإبلاغ عن أي تلف أو نقص.
4. عدم استعمال مطبوعات المكتب أو أختامه إلا في عمل مكلف به ومعتمد.$t$))
, 'المدير العام' where not exists (select 1 from public.reg_docs where code = 'supplies');

insert into public.reg_docs(code, no, title, version, major, effective, pages, published_by)
select 'accounts', 5, 'إقرار حسابات الدخول وكلمات المرور', 1, true, null, jsonb_build_array(
  jsonb_build_object('t', 'حسابات الدخول وكلمات المرور', 'md', $t$أقر أنا الموقّع أدناه بأن حسابي على أنظمة المكتب شخصي، وأنني مسؤول عن كل ما يتم من خلاله، وأتعهد بما يلي:

1. عدم إطلاع أي شخص على كلمة المرور الخاصة بي، وعدم استعمال حساب غيري.
2. عدم حفظ كلمات مرور الممولين أو كتابتها خارج المكان المخصص لها على البرنامج.
3. عدم الدخول على حسابات الممولين لدى الجهات الرسمية إلا لتنفيذ مهمة مكلف بها.
4. الخروج من الحسابات عند ترك الجهاز، وإبلاغ الإدارة فوراً عند الاشتباه في دخول غير مصرح به.$t$))
, 'المدير العام' where not exists (select 1 from public.reg_docs where code = 'accounts');

insert into public.reg_docs(code, no, title, version, major, effective, pages, published_by)
select 'care', 6, 'إقرار وتعهد بالعناية المهنية ووقت العمل والإنترنت', 1, true, null, jsonb_build_array(
  jsonb_build_object('t', 'العناية المهنية ووقت العمل', 'md', $t$أقر أنا الموقّع أدناه بأن عملي بالمكتب يقتضي عناية مهنية تليق بثقة الممولين، وبأن وقت العمل وإنترنت المكتب مخصصان للعمل، وأتعهد بما يلي:

1. بذل العناية المهنية اللازمة في كل ما أُكلف به، وفحص المستندات والتحقق من صحة البيانات، ومراجعة عملي قبل تسليمه.
2. طلب التوجيه من رئيسي عند الشك في أي معالجة محاسبية أو ضريبية، وعدم الاعتماد على التخمين.
3. تخصيص وقت العمل كاملاً لأداء المهام المكلف بها، وعدم إهداره في أغراض شخصية.
4. عدم استخدام إنترنت المكتب في أغراض شخصية، ومنها مشاهدة المقاطع وتحميل الملفات وتصفح مواقع التواصل.
5. عدم إعطاء كلمة مرور شبكة المكتب لأي شخص، وعدم توصيل أجهزة شخصية بها دون إذن.

وأقر بعلمي بأن باقة الإنترنت بالمكتب محدودة، وأن استهلاكها في غير العمل يؤثر سلباً على سير العمل بالمكتب وعلى مواعيد الممولين.$t$))
, 'المدير العام' where not exists (select 1 from public.reg_docs where code = 'care');

insert into public.reg_docs(code, no, title, version, major, effective, pages, published_by)
select 'visa', 7, 'إقرار استلام بطاقة سداد بنكية (فيزا)', 1, true, null, jsonb_build_array(
  jsonb_build_object('t', 'استلام فيزا للسداد', 'md', $t$أقر أنا الموقّع أدناه بأنني استلمت من المكتب بطاقة السداد المبينة فيما يلي على سبيل العهدة:

{{item}}

وأتعهد بما يلي:

1. استخدام البطاقة في الغرض المبين وفي حدود المبلغ المحدد، وعدم استخدامها في أي غرض شخصي.
2. عدم السحب النقدي بها إلا بإذن إلكتروني من المدير العام على برنامج المكتب.
3. عدم تسليم البطاقة أو إفشاء رقمها السري لأي شخص، وعدم تصويرها أو حفظ بياناتها على أي موقع أو تطبيق أو جهاز.
4. إرفاق إيصال كل عملية على البرنامج في يوم السداد ذاته.
5. رد البطاقة فور انتهاء الغرض أو في الموعد المحدد، أيهما أسبق.
6. إبلاغ المدير العام فوراً عند فقد البطاقة أو سرقتها أو الاشتباه في عملية غير معروفة، لإيقافها.

وأتحمل قيمة ما يُستخدم في غير الغرض المبين بعد التحقيق وفي الحدود التي يقررها القانون.$t$))
, 'المدير العام' where not exists (select 1 from public.reg_docs where code = 'visa');

-- ───── دوال مساعدة (داخلية) ─────
create or replace function public.reg_me() returns text
language plpgsql stable security definer set search_path = public as $$
declare me text := app_uid()::text;
begin
  if me is null then raise exception 'سجّل دخولك الأول'; end if;
  return me;
end $$;

create or replace function public.reg_gm() returns text
language plpgsql stable security definer set search_path = public as $$
begin
  if not coalesce(app_is_gm(), false) then raise exception 'للمدير العام بس'; end if;
  return app_uid()::text;
end $$;

create or replace function public.reg_day() returns date language sql stable as $$ select (now() at time zone 'Africa/Cairo')::date $$;

-- المستندات المطلوبة من موظف: آخر نسخة من كل مستند، وتوقيعه لو موجود على نسخة من بعد آخر تعديل جوهري
create or replace function public.reg_todo(p_user text)
returns table (doc_id bigint, code text, no int, title text, version int, effective date, published_at timestamptz, n int, item_id bigint, sign_id bigint, signed_at timestamptz)
language sql stable security definer set search_path = public as $$
  with d as (select distinct on (x.code) x.* from reg_docs x order by x.code, x.version desc),
       m as (select x.code, max(x.version) v from reg_docs x where x.major group by x.code),
       r as (select d.*, i.id as item from d left join reg_items i on i.kind = d.code and i.user_id = p_user and i.returned_at is null
              where d.code not in ('laptop', 'visa') or i.id is not null)
  select r.id, r.code, r.no, r.title, r.version, r.effective, r.published_at, jsonb_array_length(r.pages), r.item, s.id, s.at
    from r left join m on m.code = r.code
    left join lateral (select g.id, g.at from reg_signs g where g.user_id = p_user and g.code = r.code and g.version >= coalesce(m.v, 1)
                          and g.item_id is not distinct from r.item order by g.id desc limit 1) s on true
   order by r.no, r.item $$;

create or replace function public.reg_item_json(i public.reg_items) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', i.id, 'kind', i.kind, 'user', i.user_id, 'info', i.info, 'given_at', i.given_at, 'due_at', i.due_at, 'returned_at', i.returned_at, 'return_note', i.return_note,
    'signed_at', (select max(at) from reg_signs where item_id = i.id), 'sign_id', (select max(id) from reg_signs where item_id = i.id),
    'receipts', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'amount', c.amount, 'note', c.note, 'name', c.name, 'type', c.type, 'at', c.at) order by c.id), '[]'::jsonb) from reg_receipts c where c.item_id = i.id)) $$;

create or replace function public.reg_docs_of(p_user text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', t.doc_id, 'code', t.code, 'no', t.no, 'title', t.title, 'version', t.version, 'effective', t.effective, 'published_at', t.published_at,
      'n', t.n, 'item', (select reg_item_json(i) from reg_items i where i.id = t.item_id), 'sign', t.sign_id, 'signed_at', t.signed_at,
      'pages', (select coalesce(jsonb_object_agg(p.page, p.at), '{}'::jsonb) from reg_pages p where p.user_id = p_user and p.doc_id = t.doc_id)) order by t.no, t.item_id), '[]'::jsonb)
    from reg_todo(p_user) t $$;

create or replace function public.reg_file_type(b bytea) returns text language sql immutable as $$
  select case when substring(b from 1 for 4) = '\x25504446'::bytea then 'application/pdf' when substring(b from 1 for 3) = '\xffd8ff'::bytea then 'image/jpeg' end $$;

create or replace function public.reg_tell(p_from text, p_to text, p_body text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_from is distinct from p_to and to_regclass('public.msg_messages') is not null then
    execute 'insert into public.msg_messages(from_id, to_id, body) values ($1, $2, $3)' using p_from, p_to, p_body;
  end if;
end $$;

-- ───── الموظف ─────
-- req: القفل شغال على المستخدم ده؟  ok: وقّع كل المطلوب؟
create or replace function public.reg_gate() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me text := app_uid()::text;
begin
  if me is null or coalesce(app_is_gm(), false) or not coalesce((select (value->>'on')::boolean from hr_settings where key = 'reg_required' limit 1), false) then
    return '{"req":false,"ok":true}';
  end if;
  return jsonb_build_object('req', true, 'ok', not exists (select 1 from reg_todo(me) where sign_id is null));
end $$;

create or replace function public.reg_state() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me text := reg_me(); gm boolean := coalesce(app_is_gm(), false);
begin
  return reg_gate() || jsonb_build_object(
    'docs', case when gm then '[]'::jsonb else reg_docs_of(me) end,
    'pend', case when gm then (select count(*) from perm_requests q join app_users u on u.id::text = q.user_id where q.status = 'wait' and u.status = 'approved') else 0 end,
    'last', case when gm then (select coalesce(max(id), 0) from perm_requests where status = 'wait') else 0 end);
end $$;

create or replace function public.reg_doc(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform reg_me();
  return (select to_jsonb(d) - 'published_by' from reg_docs d where d.id = p_id);
end $$;

-- الموافقة على صفحة: بالترتيب، ومن غير نط
create or replace function public.reg_page_ok(p_doc bigint, p_page int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me text := reg_me(); t record;
begin
  select * into t from reg_todo(me) where doc_id = p_doc limit 1;
  if t.doc_id is null then raise exception 'المستند ده اتغيّر، حدّث الصفحة'; end if;
  if p_page is null or p_page < 1 or p_page > t.n then raise exception 'الصفحة دي مش موجودة'; end if;
  if p_page > 1 and not exists (select 1 from reg_pages where user_id = me and doc_id = p_doc and page = p_page - 1) then raise exception 'وافق على الصفحة اللي قبلها الأول'; end if;
  insert into reg_pages(user_id, doc_id, page) values (me, p_doc, p_page) on conflict do nothing;
  return reg_state();
end $$;

-- «اطلعت ووافقت» = توقيع إلكتروني
create or replace function public.reg_sign(p_doc bigint, p_item bigint default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me text := reg_me(); t record; u jsonb;
begin
  if coalesce(app_is_gm(), false) then raise exception 'المدير العام مش مطلوب منه توقيع'; end if;
  perform pg_advisory_xact_lock(hashtext('reg_sign' || me));
  select * into t from reg_todo(me) where doc_id = p_doc and item_id is not distinct from p_item;
  if t.doc_id is null then raise exception 'المستند ده اتغيّر، حدّث الصفحة'; end if;
  if t.sign_id is null then
    if t.n > 1 and (select count(*) from reg_pages where user_id = me and doc_id = p_doc and page <= t.n) < t.n then raise exception 'وافق على كل الصفحات الأول'; end if;
    if t.code <> 'reg' and exists (select 1 from reg_todo(me) x where x.code = 'reg' and x.sign_id is null) then raise exception 'وقّع اللائحة الداخلية الأول'; end if;
    select to_jsonb(x) into u from app_users x where x.id::text = me;
    insert into reg_signs(user_id, user_name, user_role, user_email, doc_id, code, version, item_id)
      values (me, coalesce(u->>'name', '—'), case when u->>'role' = 'admin' then 'مدير' else 'موظف' end, u->>'email', p_doc, t.code, t.version, p_item);
  end if;
  return reg_state();
end $$;

-- المستند الموقّع بنسخته وقت التوقيع: لصاحبه وللمدير العام
create or replace function public.reg_signed(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me text := reg_me();
begin
  return (select jsonb_build_object('sign', to_jsonb(s), 'doc', to_jsonb(d) - 'published_by', 'item', (select reg_item_json(i) from reg_items i where i.id = s.item_id),
            'pages', (select coalesce(jsonb_object_agg(p.page, p.at), '{}'::jsonb) from reg_pages p where p.user_id = s.user_id and p.doc_id = s.doc_id))
            from reg_signs s join reg_docs d on d.id = s.doc_id where s.id = p_id and (s.user_id = me or app_is_gm()));
end $$;

-- إيصال سداد بالفيزا
create or replace function public.reg_receipt_add(p_item bigint, p_amount numeric, p_note text, p_name text, p_data text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me text := reg_me(); i public.reg_items; b bytea; t text;
begin
  select * into i from reg_items where id = p_item and kind = 'visa' for update;
  if i.id is null or (i.user_id <> me and not app_is_gm()) then raise exception 'العهدة دي مش متاحة ليك'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > 100000000 then raise exception 'اكتب مبلغ السداد'; end if;
  if length(coalesce(p_data, '')) > 7200000 then raise exception 'حجم الإيصال أكبر من 5 ميجا'; end if;
  if (select count(*) from reg_receipts where item_id = p_item) >= 30 then raise exception '30 إيصال بالكتير للعهدة الواحدة'; end if;
  b := decode(coalesce(p_data, ''), 'base64'); t := reg_file_type(b);
  if t is null then raise exception 'الإيصال لازم يكون PDF أو صورة'; end if;
  insert into reg_receipts(item_id, amount, note, name, type, data, by_user)
    values (p_item, p_amount, left(nullif(btrim(coalesce(p_note, '')), ''), 300), left(coalesce(nullif(btrim(p_name), ''), 'إيصال'), 150), t, b, me);
  return reg_item_json(i);
end $$;

create or replace function public.reg_receipt_file(p_id bigint) returns text
language plpgsql stable security definer set search_path = public as $$
declare me text := reg_me();
begin
  return (select replace(encode(c.data, 'base64'), E'\n', '') from reg_receipts c join reg_items i on i.id = c.item_id where c.id = p_id and (i.user_id = me or app_is_gm()));
end $$;

-- ───── المدير العام ─────
create or replace function public.reg_admin() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform reg_gm();
  return jsonb_build_object(
    'on', coalesce((select (value->>'on')::boolean from hr_settings where key = 'reg_required' limit 1), false),
    'docs', (select jsonb_agg(jsonb_build_object('id', d.id, 'code', d.code, 'no', d.no, 'title', d.title, 'version', d.version, 'major', d.major, 'effective', d.effective, 'published_at', d.published_at, 'pages', d.pages) order by d.no)
               from (select distinct on (code) * from reg_docs order by code, version desc) d),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id::text, 'name', u.name, 'docs', reg_docs_of(u.id::text)) order by u.name), '[]'::jsonb)
                 from app_users u where u.status = 'approved' and not coalesce(u.is_gm, false)),
    'items', (select coalesce(jsonb_agg(reg_item_json(i) || jsonb_build_object('name', (select name from app_users where id::text = i.user_id)) order by i.id desc), '[]'::jsonb) from reg_items i));
end $$;

create or replace function public.reg_required_set(p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform reg_gm();
  update hr_settings set value = value || jsonb_build_object('on', coalesce(p_on, false)) where key = 'reg_required';
end $$;

-- نشر نسخة جديدة. التعديل البسيط بيسيب التوقيعات القديمة وموافقات الصفحات زي ما هي
create or replace function public.reg_publish(p_code text, p_base int, p_pages jsonb, p_major boolean) returns int
language plpgsql security definer set search_path = public as $$
declare me text := reg_gm(); d public.reg_docs; e jsonb; v bigint;
begin
  perform pg_advisory_xact_lock(hashtext('reg_publish'));
  select * into d from reg_docs where code = p_code order by version desc limit 1;
  if d.id is null then raise exception 'المستند ده مش موجود'; end if;
  if d.version is distinct from p_base then raise exception 'المستند اتنشر منه نسخة أحدث، حدّث الصفحة'; end if;
  if jsonb_typeof(p_pages) is distinct from 'array' or jsonb_array_length(p_pages) <> jsonb_array_length(d.pages) then raise exception 'عدد الصفحات مش مظبوط'; end if;
  if length(p_pages::text) > 300000 then raise exception 'النص طويل قوي'; end if;
  for e in select * from jsonb_array_elements(p_pages) loop
    if coalesce(btrim(e->>'t'), '') = '' or coalesce(btrim(e->>'md'), '') = '' then raise exception 'فيه صفحة فاضية'; end if;
  end loop;
  if p_code in ('laptop', 'visa') and position('{{item}}' in (p_pages->0->>'md')) = 0 then raise exception 'سيب {{item}} في مكانها، دي مكان بيانات العهدة'; end if;
  if p_pages = d.pages then raise exception 'مفيش أي تعديل في النص'; end if;
  insert into reg_docs(code, no, title, version, major, effective, pages, published_by)
    values (d.code, d.no, d.title, d.version + 1, coalesce(p_major, true), d.effective, p_pages, me) returning id into v;
  if not coalesce(p_major, true) then insert into reg_pages(user_id, doc_id, page, at) select user_id, v, page, at from reg_pages where doc_id = d.id; end if;
  return d.version + 1;
end $$;

create or replace function public.reg_item_give(p_kind text, p_user text, p_info jsonb, p_due timestamptz default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare me text := reg_gm(); j jsonb := '{}'::jsonb; k text; v text; r bigint; who text;
begin
  if p_kind is null or p_kind not in ('laptop', 'visa') then raise exception 'نوع العهدة مش معروف'; end if;
  if not exists (select 1 from app_users where id::text = p_user and status = 'approved' and not coalesce(is_gm, false)) then raise exception 'اختار الموظف'; end if;
  foreach k in array case p_kind when 'laptop' then array['model', 'serial', 'extras', 'state', 'date'] else array['bank', 'last4', 'purpose', 'max'] end loop
    v := nullif(btrim(coalesce(p_info->>k, '')), '');
    if v is null and k <> 'extras' then raise exception 'كمّل بيانات العهدة'; end if;
    if length(v) > 200 then raise exception 'البيانات طويلة قوي'; end if;
    if p_kind = 'visa' and k <> 'last4' and regexp_replace(translate(v, '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[\s-]', '', 'g') ~ '\d{12,}' then raise exception 'رقم البطاقة الكامل ممنوع يتكتب هنا، آخر أربع أرقام بس'; end if;
    j := j || jsonb_build_object(k, v);
  end loop;
  if p_kind = 'visa' then
    if j->>'last4' !~ '^[0-9]{4}$' then raise exception 'اكتب آخر أربع أرقام بس'; end if;
    if j->>'max' !~ '^[0-9]+(\.[0-9]+)?$' or (j->>'max')::numeric <= 0 then raise exception 'اكتب الحد الأقصى للسداد بالأرقام'; end if;
    if p_due is null or p_due <= now() then raise exception 'موعد الرد لازم يكون بعد دلوقتي'; end if;
    select u.name into who from reg_items i join app_users u on u.id::text = i.user_id where i.kind = 'visa' and i.returned_at is null and i.info->>'last4' = j->>'last4' and i.info->>'bank' = j->>'bank' limit 1;
  else
    select u.name into who from reg_items i join app_users u on u.id::text = i.user_id where i.kind = 'laptop' and i.returned_at is null and lower(i.info->>'serial') = lower(j->>'serial') limit 1;
  end if;
  if who is not null then raise exception 'العهدة دي لسه مع %، سجّل استلامها منه الأول', who; end if;
  insert into reg_items(kind, user_id, info, given_by, due_at) values (p_kind, p_user, j, me, case when p_kind = 'visa' then p_due end) returning id into r;
  return r;
end $$;

create or replace function public.reg_item_return(p_id bigint, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform reg_gm();
  update reg_items set returned_at = now(), return_note = left(nullif(btrim(coalesce(p_note, '')), ''), 300) where id = p_id and returned_at is null;
  if not found then raise exception 'العهدة دي اتسجّل ردها قبل كده'; end if;
end $$;

-- ───── طلبات الإذن ─────
create or replace function public.perm_used(p_user text, p_day date) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from perm_requests where user_id = p_user and status = 'ok' and kind in ('late', 'early') and to_char(day, 'YYYY-MM') = to_char(p_day, 'YYYY-MM') $$;
-- أيام الإجازة المسجلة في الحضور في سنة اليوم ده
create or replace function public.perm_taken(p_user text, p_day date) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from hr_attendance_log where employee_id::text = p_user and status::text = 'leave' and left(work_date::text, 4) = to_char(p_day, 'YYYY') $$;

create or replace function public.perm_json(q public.perm_requests) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(q) - 'file_data' - 'at_time' || jsonb_build_object('at_time', to_char(q.at_time, 'HH24:MI'), 'by', (select name from app_users where id::text = q.decided_by),
    'late_ask', q.created_at at time zone 'Africa/Cairo' > q.day + time '10:00',
    'used', perm_used(q.user_id, q.day), 'taken', perm_taken(q.user_id, q.day), 'quota', (select days from perm_quota where user_id = q.user_id)) $$;

create or replace function public.perm_mine() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me text := reg_me();
begin
  return jsonb_build_object('used', perm_used(me, reg_day()), 'taken', perm_taken(me, reg_day()), 'quota', (select days from perm_quota where user_id = me),
    'list', (select coalesce(jsonb_agg(perm_json(q) order by q.id desc), '[]'::jsonb) from (select * from perm_requests where user_id = me order by id desc limit 60) q));
end $$;

create or replace function public.perm_send(p_kind text, p_day date, p_day_to date, p_time text, p_reason text, p_file_name text default null, p_file_data text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me text := reg_me(); r text := nullif(btrim(coalesce(p_reason, '')), ''); t time; e date := coalesce(p_day_to, p_day); b bytea; ft text; d date := reg_day();
begin
  if coalesce(app_is_gm(), false) then raise exception 'المدير العام مش محتاج إذن'; end if;
  if p_kind is null or p_kind not in ('late', 'absent', 'early') then raise exception 'اختار نوع الإذن'; end if;
  if p_day is null then raise exception 'اختار اليوم'; end if;
  if r is null then raise exception 'اكتب السبب'; end if;
  if length(r) > 500 then raise exception 'السبب طويل قوي'; end if;
  if extract(dow from p_day) = 5 then raise exception 'الجمعة راحة أسبوعية، مش محتاجة إذن'; end if;
  if p_day > d + 90 then raise exception 'اليوم بعيد قوي'; end if;
  if p_kind = 'absent' then
    if p_day < d - 3 then raise exception 'فات أكتر من 3 أيام على الغياب، كلّم المدير العام'; end if;
    if e < p_day or e > p_day + 40 then raise exception 'آخر يوم مش مظبوط'; end if;
  else
    e := p_day;
    if p_day < d then raise exception 'اليوم ده عدّى'; end if;
    begin t := p_time::time; exception when others then t := null; end;
    if t is null then raise exception 'اكتب الساعة'; end if;
  end if;
  perform pg_advisory_xact_lock(hashtext('perm' || me));
  if exists (select 1 from perm_requests where user_id = me and kind = p_kind and status in ('wait', 'ok') and day <= e and day_to >= p_day) then raise exception 'عندك طلب من نفس النوع في اليوم ده'; end if;
  if nullif(p_file_data, '') is not null then
    if length(p_file_data) > 7200000 then raise exception 'حجم المرفق أكبر من 5 ميجا'; end if;
    b := decode(p_file_data, 'base64'); ft := reg_file_type(b);
    if ft is null then raise exception 'المرفق لازم يكون PDF أو صورة'; end if;
  end if;
  insert into perm_requests(user_id, kind, day, day_to, at_time, reason, file_name, file_type, file_data, no_punch)
    values (me, p_kind, p_day, e, t, r, case when b is not null then left(coalesce(nullif(btrim(p_file_name), ''), 'مرفق'), 150) end, ft, b,
      not exists (select 1 from hr_attendance_log l where l.employee_id::text = me and left(l.work_date::text, 10) = to_char(d, 'YYYY-MM-DD') and nullif(l.check_in::text, '') is not null));
  return perm_mine();
end $$;

create or replace function public.perm_cancel(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me text := reg_me();
begin
  update perm_requests set status = 'cancel', decided_at = now() where id = p_id and user_id = me and status = 'wait';
  if not found then raise exception 'الطلب ده اترد عليه خلاص'; end if;
  return perm_mine();
end $$;

create or replace function public.perm_file(p_id bigint) returns text
language plpgsql stable security definer set search_path = public as $$
declare me text := reg_me();
begin
  return (select replace(encode(file_data, 'base64'), E'\n', '') from perm_requests where id = p_id and (user_id = me or app_is_gm()));
end $$;

create or replace function public.perm_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform reg_gm();
  return jsonb_build_object(
    'list', (select coalesce(jsonb_agg(perm_json(q) || jsonb_build_object('name', (select name from app_users where id::text = q.user_id)) order by q.id desc), '[]'::jsonb)
               from (select * from perm_requests where status <> 'cancel' order by (status = 'wait') desc, id desc limit 300) q),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id::text, 'name', u.name, 'quota', (select days from perm_quota where user_id = u.id::text), 'taken', perm_taken(u.id::text, reg_day())) order by u.name), '[]'::jsonb)
                 from app_users u where u.status = 'approved' and not coalesce(u.is_gm, false)));
end $$;

create or replace function public.perm_quota_set(p_quota jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare k text; v text;
begin
  perform reg_gm();
  for k, v in select * from jsonb_each_text(coalesce(p_quota, '{}'::jsonb)) loop
    if nullif(btrim(coalesce(v, '')), '') is null then delete from perm_quota where user_id = k; continue; end if;
    if v !~ '^[0-9]{1,2}$' or v::int > 60 then raise exception 'رصيد الإجازات من 0 لـ 60 يوم'; end if;
    insert into perm_quota(user_id, days) values (k, v::int) on conflict (user_id) do update set days = excluded.days;
  end loop;
end $$;

-- موافقة أو رفض بسبب، أو إلغاء موافقة سابقة. الموافقة على الغياب بتسجّل الأيام «إجازة»، وإلغاؤها بيشيل اللي اتسجل منها بس
create or replace function public.perm_decide(p_id bigint, p_ok boolean, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare me text := reg_gm(); q public.perm_requests; r text := nullif(btrim(coalesce(p_note, '')), ''); x date; tag text; st text; lbl text;
begin
  select * into q from perm_requests where id = p_id for update;
  if q.id is null or p_ok is null then raise exception 'الطلب ده مش موجود'; end if;
  if not (q.status = 'wait' or (q.status = 'ok' and not p_ok)) then raise exception 'الطلب ده اترد عليه خلاص'; end if;
  if not p_ok and r is null then raise exception 'اكتب سبب الرفض'; end if;
  if length(r) > 500 then raise exception 'السبب طويل قوي'; end if;
  tag := 'إذن غياب إلكتروني رقم ' || q.id;
  if q.kind = 'absent' then
    for x in select g::date from generate_series(q.day, q.day_to, interval '1 day') g where extract(dow from g) <> 5 loop
      if p_ok then
        st := null;
        select l.status::text into st from hr_attendance_log l where l.employee_id::text = q.user_id and left(l.work_date::text, 10) = to_char(x, 'YYYY-MM-DD') limit 1;
        if st = 'present' then raise exception 'الموظف مسجّل حضور يوم %، عدّل الحضور الأول', to_char(x, 'YYYY-MM-DD'); end if;
        if st is null then
          insert into hr_attendance_log(employee_id, employee_name, work_date, status, notes, source, created_by)
            select u.id, u.name, x, 'leave', tag, 'manual', (select name from app_users where id::text = me) from app_users u where u.id::text = q.user_id;
        elsif st = 'absent' then
          update hr_attendance_log set status = 'leave', notes = tag where employee_id::text = q.user_id and left(work_date::text, 10) = to_char(x, 'YYYY-MM-DD');
        end if;
      else
        delete from hr_attendance_log where employee_id::text = q.user_id and left(work_date::text, 10) = to_char(x, 'YYYY-MM-DD') and status::text = 'leave' and notes = tag;
      end if;
    end loop;
  end if;
  update perm_requests set status = case when p_ok then 'ok' else 'no' end, decided_by = me, decided_at = now(), decision_note = r where id = p_id;
  lbl := case q.kind when 'late' then 'إذن التأخير' when 'early' then 'إذن الانصراف المبكر' else 'إذن الغياب' end || ' يوم ' || to_char(q.day, 'YYYY-MM-DD')
      || case when q.day_to > q.day then ' لحد ' || to_char(q.day_to, 'YYYY-MM-DD') else '' end;
  perform reg_tell(me, q.user_id, lbl || case when p_ok then ': تمت الموافقة.' else ': مرفوض. السبب: ' || r end);
end $$;

-- الأذونات المقبولة في فترة، عشان التأخير والانصراف المبكر بإذن مايتحسبوش. من غير أسباب، زي بيانات التقييم.
-- mis: المأموريات من 24/12/2026، اللي بتتحسب من غير فترة السماح (مادة 12)
create or replace function public.perm_days(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare m jsonb := '[]'::jsonb;
begin
  perform reg_me();
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then raise exception 'الفترة غير صحيحة'; end if;
  if p_to >= date '2026-12-24' and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'hr_attendance_log' and column_name = 'is_mission') then
    select coalesce(jsonb_agg(l.employee_id::text || '|' || left(l.work_date::text, 10)), '[]'::jsonb) into m from hr_attendance_log l
     where l.is_mission and l.work_date::date between greatest(p_from, date '2026-12-24') and p_to;
  end if;
  return jsonb_build_object('mis', m, 'ok', (select coalesce(jsonb_agg(jsonb_build_object('emp', user_id, 'd', to_char(day, 'YYYY-MM-DD'), 'k', kind, 't', to_char(at_time, 'HH24:MI'))), '[]'::jsonb)
    from perm_requests where status = 'ok' and kind in ('late', 'early') and day between p_from and p_to));
end $$;

-- ───── القفل على الحفظ من السيرفر لحد التوقيع ─────
create or replace function public.reg_need() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if nullif(current_setting('request.headers', true), '') is not null and not (reg_gate()->>'ok')::boolean then
    raise exception 'وقّع اللائحة والإقرارات الأول من صفحة «اللائحة والإقرارات» عشان تقدر تستخدم البرنامج';
  end if;
  return null;
end $$;

do $$ declare t text; f text; r text; begin
  foreach t in array array[
    'tasks', 'daily_work_logs', 'procedure_guides', 'sap_check_items', 'claims', 'service_offers',
    'billing_clients', 'billing_services', 'billing_service_types', 'chart_accounts', 'invoices', 'cash_receipts', 'professional_fees',
    'custody_deposits', 'employee_disbursements', 'office_expenses', 'achievement_bonuses', 'hr_payslips', 'hr_pay_rates',
    'tax_assignments', 'tax_position_entries', 'taxpayer_files', 'taxpayer_lists', 'taxpayer_secrets'] loop
    continue when to_regclass('public.' || t) is null;
    execute format('drop trigger if exists a_reg_need on public.%I', t);
    execute format('create trigger a_reg_need before insert or update or delete on public.%I for each statement execute function public.reg_need()', t);
  end loop;

  -- الجداول مقفولة، والقراءة والكتابة من الدوال بس
  foreach t in array array['reg_docs', 'reg_pages', 'reg_items', 'reg_receipts', 'reg_signs', 'perm_requests', 'perm_quota'] loop
    execute format('alter table public.%I enable row level security', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on public.%I from %I', t, r); end if;
    end loop;
    -- الموقوف إيقاف كامل مابيحفظش حاجة (لو suspension.sql متشغّل)
    if to_regprocedure('public.sus_full_guard()') is not null then
      execute format('drop trigger if exists a_0_sus on public.%I', t);
      execute format('create trigger a_0_sus before insert or update or delete on public.%I for each statement execute function public.sus_full_guard()', t);
    end if;
  end loop;

  foreach f in array array['reg_me()', 'reg_gm()', 'reg_todo(text)', 'reg_item_json(public.reg_items)', 'reg_docs_of(text)', 'reg_tell(text, text, text)', 'perm_used(text, date)', 'perm_taken(text, date)', 'perm_json(public.perm_requests)', 'reg_need()',
      'reg_gate()', 'reg_state()', 'reg_doc(bigint)', 'reg_page_ok(bigint, integer)', 'reg_sign(bigint, bigint)', 'reg_signed(bigint)', 'reg_receipt_add(bigint, numeric, text, text, text)', 'reg_receipt_file(bigint)',
      'reg_admin()', 'reg_required_set(boolean)', 'reg_publish(text, integer, jsonb, boolean)', 'reg_item_give(text, text, jsonb, timestamptz)', 'reg_item_return(bigint, text)',
      'perm_mine()', 'perm_send(text, date, date, text, text, text, text)', 'perm_cancel(bigint)', 'perm_file(bigint)', 'perm_list()', 'perm_quota_set(jsonb)', 'perm_decide(bigint, boolean, text)', 'perm_days(date, date)'] loop
    execute 'revoke all on function public.' || f || ' from public';
    foreach r in array array['anon', 'authenticated'] loop
      continue when not exists (select 1 from pg_roles where rolname = r);
      if f ~ '^(reg_(me|gm|todo|item_json|docs_of|tell|need)|perm_(used|taken|json))\(' then execute format('revoke all on function public.%s from %I', f, r);
      else execute format('grant execute on function public.%s to %I', f, r); end if;
    end loop;
  end loop;
end $$;

notify pgrst, 'reload schema';
