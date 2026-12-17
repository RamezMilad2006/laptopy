/**
 * Robin's answer playbook: the question types Egyptian laptop buyers actually ask, with a short answer in
 * Egyptian Arabic and English for each. The advisor adds real devices and real prices from the catalogue;
 * nothing here invents a price, a spec or a policy.
 *
 * `pick` chooses the devices shown with the answer:
 *   'use'      -> the best devices for the use case detected in the message
 *   'cheap'    -> the cheapest devices in stock
 *   'gpu'      -> devices with a dedicated graphics card, cheapest first
 *   'upgrade'  -> devices whose RAM/storage the shop can upgrade (any device with 8GB or 256GB base)
 *   'none'     -> no devices, the answer stands on its own
 */

/** @type {{id: string, test: RegExp, ar: string, en: string, pick?: string}[]} */
export const PLAYBOOK = [
  {
    id: 'inspection_used',
    test: /أفحص|افحص|فحص|أتكد|اتاكد|أختبر|اختبر|inspect|check (it|the laptop)|what should i check/i,
    ar: 'لما تستلم الجهاز، جرّب: البطارية (بتشحن وبتقعد كام ساعة)، كل الكيبورد واللمس، الشاشة على خلفية بيضا (أي بقع أو خطوط)، المنافذ والواي فاي، والصوت والكاميرا. عندنا بنسلّم الجهاز متفحّص، وتقدر تجرّبه قبل ما تدفع.',
    en: 'When you get the device, check: the battery (charges and how long it lasts), every key and the trackpad, the screen on a white background (spots or lines), the ports, Wi-Fi, speakers and camera. We hand devices over checked, and you can test before paying.',
    pick: 'cheap',
  },
  {
    id: 'used_vs_new',
    test: /مستعمل ولا|جديد ولا|استيراد|refurb|\bused\b|pre-?owned|second ?hand|مستعمل ولا جديد/i,
    ar: 'الأجهزة استيراد: مستعملة بحالة زي الجديدة، استعمال شبه معدوم ومتفحّصة عندنا ومفيش فيها مشاكل، ومش بتيجي بكرتونتها. والضمان 3 شهور على الجهاز وشهر على البطارية.',
    en: 'The devices are imported units: used, in near-mint condition with almost no use, checked at our store with no problems, and they do not come in their original box. The warranty is 3 months on the device plus 1 month on the battery.',
    pick: 'use',
  },
  {
    id: 'ssd_vs_hdd',
    info: true,
    test: /ssd|hdd|هارد|تخزين|storage/i,
    ar: 'الـ SSD أسرع بكتير من الـ HDD: الويندوز والبرامج بيفتحوا في ثواني والجهاز بيبقى سريع في كل حاجة. كل أجهزتنا SSD، وبنكتب النوع والسعة في صفحة كل جهاز.',
    en: 'An SSD is far faster than an HDD: Windows and apps open in seconds and everything feels quicker. All our devices are SSD, and the type and size are written on every device page.',
    pick: 'use',
  },
  {
    id: 'ram_enough',
    info: true,
    test: /\bram\b|رام|ذاكرة|\bmemory\b/i,
    ar: '8 جيجا كفاية للدراسة والتصفح والشغل المكتبي، و16 جيجا هي المريحة للبرمجة والتصميم وتعدد البرامج، و32 جيجا لو بتشتغل مونتاج ثقيل أو 3D أو ماكينات افتراضية. لو مش متأكد، قولي استخدامك وأنا أقولك الرام المناسب.',
    en: '8GB is enough for study, browsing and office work; 16GB is the comfortable choice for programming, design and many open apps; 32GB is for heavy video editing, 3D or virtual machines. Tell me your use and I will tell you the right size.',
    pick: 'use',
  },
  {
    id: 'ram_upgrade',
    test: /ترقية|أزود|ازود|أغير الرام|upgrade|soldered|مدمج/i,
    ar: 'في موديلات الرام فيها مدمجة (مش بتتغير) وفي موديلات ليها سلوت فاضي ياخد ترقية. مش بنكتب حاجة مش متأكدين منها، فكلمنا على واتساب بموديل الجهاز ونقولك بالظبط الرام مدمجة ولا بتتغير.',
    en: 'Some models have soldered RAM (not upgradable), others have a free slot. We do not guess: message us on WhatsApp with the model and we will tell you exactly whether the RAM can be upgraded.',
    pick: 'none',
  },
  {
    id: 'cpu_tiers',
    info: true,
    test: /i5|i7|i9|ryzen|معالج|بروسيسور|processor|\bcpu\b|جيل|generation/i,
    ar: 'الترتيب باختصار: i3 للاستخدام الخفيف، i5 للدراسة والشغل والبرمجة العادية، i7 للبرمجة التقيلة والمونتاج والـ CAD، i9 للأعمال الاحترافية. المهم كمان الجيل: i5 من جيل أحدث بيكسب i7 قديم في حاجات كتير. و Ryzen 5/7 من AMD نفس الترتيب.',
    en: 'In short: i3 for light use, i5 for study, office and everyday programming, i7 for heavy programming, video editing and CAD, i9 for professional work. The generation matters too: a newer i5 often beats an older i7. AMD Ryzen 5/7 sits in the same order.',
    pick: 'use',
  },
  {
    id: 'gpu_need',
    info: true,
    test: /كارت|جرافيك|gpu|graphics|rtx|gtx|quadro/i,
    ar: 'الكارت المدمج كفاية للدراسة والبرمجة والتصفح، أما الجيمنج والمونتاج والتصميم 3D فمحتاج كارت مخصص (RTX أو Quadro أو Radeon Pro). دي أجهزة بكارت مخصص:',
    en: 'Integrated graphics is enough for study, programming and browsing; gaming, video editing and 3D need a dedicated card (RTX, Quadro or Radeon Pro). These have a dedicated GPU:',
    pick: 'gpu',
  },
  {
    id: 'screen_types',
    info: true,
    test: /شاشة|screen|display|oled|ips|fhd|4k|2k|touch|لمس|refresh|هرتز/i,
    ar: 'FHD (1920×1080) كفاية لمعظم الناس، و2K/4K أدق بس بياكلوا البطارية. شاشة IPS ألوانها أحسن من TN، ولو بتصمم دور على ألوان دقيقة، ولو بتلعب دور على 144Hz أو أكتر. اللمس مفيد في الـ 2-in-1.',
    en: 'FHD (1920×1080) suits most people; 2K/4K is sharper but costs battery life. An IPS panel has better colours than TN; for design look for colour accuracy, for gaming 144Hz or more. Touch matters on 2-in-1 devices.',
    pick: 'use',
  },
  {
    id: 'battery_life',
    info: true,
    test: /بطارية|battery|بيخلص|بتقعد/i,
    ar: 'عمر البطارية بيعتمد على الاستخدام: الشغل المكتبي والتصفح بياكلوا بطارية أقل بكتير من الجيمنج أو الرندر. لو محتاج بطارية طويلة، دوّر على معالج فئة U وشاشة FHD، وابعد عن كروت الشاشة القوية. ولو بطارية جهازك بتخلص بسرعة، أول حاجة نعملها إننا نقيسها ونشوف محتاجة تغيير.',
    en: 'Battery life depends on the use: office work and browsing drain far less than gaming or rendering. For long battery life look for a U-series CPU and an FHD screen, and avoid heavy GPUs. If your current battery drains fast, we can test it and tell you whether it needs replacing.',
    pick: 'use',
  },
  {
    id: 'overheating',
    test: /سخون|حرارة|مروحة|صوت عالي|overheat|thermal|fan|تنظيف|معجون|repaste/i,
    ar: 'السخونة غالبًا سببها تراب في المروحة أو معجون حراري قديم. بنعمل تنظيم وتغيير معجون حراري، ولو جهاز عندك بيسخن بسرعة كلمنا على واتساب ونقولك التكلفة.',
    en: 'Overheating is usually dust in the fan or old thermal paste. We clean and repaste; if a device you bought from us heats up quickly, message us and we will tell you the cost.',
    pick: 'none',
  },
  {
    id: 'charger',
    info: true,
    test: /شاحن|charger|باور|power|adapter|65w|usb-?c/i,
    ar: 'الشاحن بنكتبه في وصف كل جهاز مع فرق السعر لو هو زيادة، لأن بعض الأجهزة بتيجي من غير شاحن أو بشاحن أقوى. الشاحن USB-C بقدرة 65W كفاية لأجهزة فئة U، والأجهزة بكارت شاشة قوي محتاجة شاحن أكبر (130W-240W).',
    en: 'The charger is written in each device description with the extra cost when there is one, because some units ship without a charger or with a stronger one. A 65W USB-C charger is enough for U-series devices; machines with a strong GPU need 130W-240W.',
    pick: 'none',
  },
  {
    id: 'warranty',
    test: /ضمان|warranty|guarantee|ضمانه/i,
    ar: 'الضمان 3 شهور على الجهاز، وشهر على البطارية، على كل الأجهزة من غير استثناء.',
    en: 'Every device carries a 3-month warranty, plus 1 month on the battery. No exceptions.',
    pick: 'none',
  },
  {
    id: 'installments',
    test: /تقسيط|قسط|installment|installments|valU|فاليو/i,
    ar: 'مفيش تقسيط عندنا. الدفع كاش أو تحويل بنكي. التوصيل متاح لكل محافظات مصر: بتدفع عربون الأول والباقي عند الاستلام، أو تحويل بكامل المبلغ قبل التسليم. الدفع كاش عند الاستلام من الفرع بس.',
    en: 'We do not offer installments. Payment is cash or bank transfer. Delivery is available anywhere in Egypt: a deposit first and the rest on delivery, or the full amount transferred before handover. Cash on delivery only when you collect from our branch.',
    pick: 'none',
  },
  {
    id: 'discount',
    test: /فصال|تخفيض|خصم|أرخص ليا|discount|negotiat|deal|offer/i,
    ar: 'أسعارنا على الموقع هي أسعارنا النهائية، ومش بنعمل خصم على السعر نفسه. اللي بنعمله إننا نرشحلك الجهاز الأنسب لميزانيتك بالظبط — قولي الميزانية وأنا أجبلك أقرب اختيارات في الحدود دي.',
    en: 'The prices on the site are our final prices; we do not discount the price itself. What we do is find the right device for your exact budget - tell me the budget and I will show you the closest options.',
    pick: 'cheap',
  },
  {
    id: 'box_contents',
    test: /في العلبة|الكرتونة|بيجي معاه|in the box|comes with|accessories/i,
    ar: 'الجهاز نفسه، والشاحن لو مكتوب في وصف الجهاز إنه معاه. بنكتب في وصف كل جهاز الشاحن بالظبط وسعره لو هو زيادة، عشان متتفاجئش.',
    en: 'The device itself, plus the charger when the description says it is included. Each description names the charger and its price when it costs extra, so there are no surprises.',
    pick: 'none',
  },
  {
    id: 'ports',
    test: /منافذ|usb|hdmi|thunderbolt|منفذ|ports|دوك|dock/i,
    ar: 'المنافذ بتختلف من موديل للتاني، وبنكتبها في صفحة الجهاز لما تكون متاحة عندنا. أغلب الأجهزة الحديثة فيها USB-C وHDMI، ولو محتاج Thunderbolt أو دوك معين قولنا الموديل وهنأكدلك.',
    en: 'Ports differ by model and are listed on the device page when we have them. Most modern devices have USB-C and HDMI; if you need Thunderbolt or a specific dock, tell us the model and we will confirm.',
    pick: 'none',
  },
  {
    id: 'os_windows',
    test: /ويندوز|windows|أوفيس|office|نظام|system/i,
    ar: 'الأجهزة بتيجي بنظام التشغيل اللي مكتوب في صفحة الجهاز، ولو محتاج ويندوز متثبت وجاهز قولنا قبل الاستلام. الأوفيس مش جزء من الجهاز إلا لو مكتوب.',
    en: 'Devices ship with the operating system listed on the page; if you want Windows installed and ready, tell us before delivery. Office is not included unless stated.',
    pick: 'none',
  },
  {
    id: 'delivery',
    test: /توصيل|بتوصل|شحن|دليفري|delivery|shipping|استلام|أستلم/i,
    ar: 'التوصيل متاح لكل محافظات مصر، والتكلفة والميعاد بنتفق عليهم على واتساب حسب العنوان. الدفع عند التوصيل: عربون الأول والباقي وقت الاستلام، أو تحويل بكامل المبلغ قبل التسليم. وتقدر كمان تستلم من الفرع في الهرم (الجيزة) وتدفع كاش في المحل.',
    en: 'We deliver anywhere in Egypt; the cost and the time are agreed on WhatsApp by address. On delivery you pay a deposit first and the rest when it arrives, or transfer the full amount before handover. You can also collect from our store in Giza and pay cash there.',
    pick: 'none',
  },
  {
    id: 'returns',
    test: /استرجاع|استبدال|أرجع|ارجع|return|refund|exchange/i,
    ar: 'الاسترجاع والاستبدال بنتفق عليهم معاك قبل الشراء وبنسجلهم في الفاتورة، عشان يبقى واضح. كلمنا على واتساب قبل ما تدفع وقولنا إيه اللي محتاجه.',
    en: 'Returns and exchanges are agreed with you before the purchase and written on the invoice so it is clear. Message us on WhatsApp before paying and tell us what you need.',
    pick: 'none',
  },
  {
    id: 'shop_info',
    test: /فين|عنوان|مكان|فرع|المحل|بتفتحوا|مواعيد|address|location|where are you|opening|hours/i,
    ar: 'المحل في الهرم، الجيزة — 48 شارع أبو العلا، بجانب كنيسة مارمينا، متفرع من شارع الطالبية. العنوان ورقم الواتساب موجودين تحت في صفحة الموقع.',
    en: 'We are in Giza (Haram): 48 Abu El-Ela street, next to Saint Mina church, off El-Talbia street. The address and WhatsApp number are in the site footer.',
    pick: 'none',
  },
  {
    id: 'brand_compare',
    info: true,
    test: /dell ولا|hp ولا|lenovo ولا|thinkpad|elitebook|probook|أحسن ماركة|best brand|which brand/i,
    ar: 'مفيش ماركة أفضل في المطلق: ThinkPad وEliteBook/ProBook وLatitude هي خطوط الشغل الاحترافية وبتدوم أكتر، وDell XPS وHP ZBook للشغل التقيل والتصميم. الأهم الموديل والجيل والحالة، مش الاسم. قولي استخدامك وميزانيتك وأنا أرشحلك من الموجود.',
    en: 'No brand wins outright: ThinkPad, EliteBook/ProBook and Latitude are the business lines built to last; XPS and ZBook are for heavy work and design. The model, generation and condition matter more than the badge. Tell me your use and budget and I will pick from our stock.',
    pick: 'use',
  },
  {
    id: 'keyboard',
    test: /كيبورد|keyboard|باك لايت|backlit|لمس الباد|trackpad/i,
    ar: 'الكيبورد الباك لايت مريح جدًا للشغل بالليل، وموجود في معظم أجهزة الشغل الاحترافية. تفاصيل الكيبورد بنأكدها لك على واتساب للموديل اللي تختاره.',
    en: 'A backlit keyboard is very handy at night and comes on most business machines. We confirm the keyboard details for the exact model you choose on WhatsApp.',
    pick: 'none',
  },
];

/** The playbook entry that matches the message, if any. */
export function matchPlaybook(text) {
  return PLAYBOOK.find((entry) => entry.test.test(text)) ?? null;
}

/** Is the customer asking a question (rather than describing what they want to buy)? */
export const isQuestion = (text) =>
  /\?|ايه|إيه|يعني|معنى|هل|ليه|ازاي|إزاي|كام|what|how|which|why|\bis\b|\bare\b|difference|explain|worth/i.test(text);
