<?php
// First version of the word filter's lists. The admin panel edits them; what is saved there wins over this file.
// red: not allowed anywhere; a story with it waits for the admin. yellow: a story stays, and the admin gets a note.
// mild: everyday slang and harmless politics, free in stories. Outside stories (names, bios, topics, rules, chat) all three are refused.
// A space in an entry also matches the words joined or with a half-space. A half-space doesn't match a full space,
// so «پدر‌سگ» leaves "the father saw the dog" alone.
declare(strict_types=1);

$list = fn(string $text): array => array_values(array_filter(array_map('trim', preg_split('/[،\n]+/u', $text))));

return [
  'sexual' => [
    'label' => 'فحش و حرف جنسی',
    'red' => $list('کیر، کیری، کیرم، کیرت، کیرش، کیرم دهنت، کیر خر، کله کیری، کس کش، کس ننت، کس‌ننه، کس خل، کس شعر، کسشر، کس لیس، کس دادن، کس کردن، کونی، کون ده، کون گشاد، کون دادن، بچه کونی، جنده، جنده خانه، جنده خونه، زن جنده، مادر جنده، خواهر جنده، مادر قحبه، قحبه، خار کسه، خار کسده، خار کونی، جاکش، دیوث، دیوس، دیوص، قرمساق، قرمصاق، قرمدنگ، لاشی، چاقال، حرومی، حروم لقمه، زنازاده، ولد زنا، گاییدن، گایید، گاییدم، گاییدمت، میگامت، بگامت، دهنتو گاییدم، بکنمت، سیکتیر، خایه مال، جق، جقی، جلق، ساک زدن، ساک بزن، پورن، پورنو، فیلم سوپر، سکس چت، آب کیر'),
    'yellow' => $list('کون، سکس، سکسی، حشری، شهوتی، شق کردن، ارگاسم، آلت تناسلی، خایه، ممه، پستان، دودول، شومبول، فاحشه، زنا، تجاوز، داف، تخمی، صیغه‌ای'),
    'mild' => $list('لخت، برهنه، حرام‌زاده، حرومزاده'),
  ],
  'gender' => [
    'label' => 'توهین جنسیتی',
    'red' => $list('اواخواهر، ابنه‌ای، اوبی، بچه باز'),
    'yellow' => $list('هرزه، بی عفت، دوجنسه، همجنس باز'),
    'mild' => $list('پتیاره، زنیکه، مرتیکه، مردیکه، سلیطه، ضعیفه، لکاته، ترشیده، خاله زنک، زن ذلیل، بی ناموس، بی غیرت، هیز'),
  ],
  'insult' => [
    'label' => 'توهین عمومی',
    'red' => $list('مادر‌سگ، سگ‌پدر، تخم سگ، پفیوز، گوه خوردن، گوه خوری، گوه خور، گوه نخور، گه خوردن، گه خوری، گه نخور، گنده گوز، ریدم، دهن سرویس'),
    'yellow' => $list('گوه، گه، گوز، گوزو، چس، شاش، ریدن'),
    'mild' => $list('پدر سوخته، پدر‌سگ، توله سگ، احمق، ابله، کودن، خنگ، نفهم، بی شعور، عوضی، آشغال، کثافت، بی شرف، بی پدر، بی عرضه، اسکل، گاگول، الاغ، انگل، زالو، لاشخور، پلشت، خفه شو، گمشو'),
  ],
  'politics' => [
    'label' => 'سیاسی',
    'red' => $list('جمهوری اسلامی، ولایت فقیه، ولی فقیه، خامنه ای، خمینی، احمدی نژاد، حسن روحانی، ابراهیم رئیسی، پزشکیان، محمد خاتمی، رفسنجانی، میرحسین موسوی، مهدی کروبی، محمدباقر قالیباف، سعید جلیلی، لاریجانی، رضا پهلوی، محمدرضا پهلوی، خاندان پهلوی، علینژاد، مسعود رجوی، مریم رجوی، مجاهدین خلق، مهسا امینی، ترامپ، بایدن، نتانیاهو، ولادیمیر پوتین، حزب الله، حماس، صهیونیست، صهیونیسم، سپاه پاسداران، بسیجی، گشت ارشاد، اصلاح طلب، اصول گرا، سلطنت طلب، تجزیه طلب، رژیم آخوندی، زن زندگی آزادی، جاوید شاه، مرگ بر آمریکا، مرگ بر اسرائیل، مرگ بر دیکتاتور، مرگ بر خامنه ای، اعدام باید گردد، وطن فروش، اجنبی پرست، یهودی پرست، اغتشاش گر، ساندیس خور، جیره خوار، مزدور سایبری، ارتش سایبری، عرزشی، khamenei، khomeini، pahlavi، donald trump، netanyahu، biden، hamas، hezbollah، islamic republic، woman life freedom، zan zendegi azadi، libtard، heil hitler'),
    'yellow' => $list('قالیباف، اپوزیسیون، براندازی، برانداز، ساواک، بسیج، آخوند، اسرائیل، منافق، منافقین، مرگ بر، trump، putin، death to'),
    'mild' => $list('انتخابات، رئیس جمهور، نماینده مجلس، کودتا، فاشیست، نازی، کمونیست، بی وطن، غرب زده، خائن، مزدور، جاسوس، مفت خور، پاچه خوار، کاسه لیس، nazi، fascist، terrorist، traitor، commie'),
  ],
  'ethnic' => [
    'label' => 'قومی، نژادی و مذهبی',
    'red' => $list('سوسمار خور، ملخ خور، ترک خر، عرب پاپتی، افغانی کثافت، کاکا سیاه، nigger، nigga، faggot، fag، tranny، shemale، chink، gook، spic، kike، wetback، paki، raghead، towelhead، sand nigger، retard، retarded'),
    'yellow' => $list('جهود، dyke، coon'),
    'mild' => $list('نجس، کافر، مرتد'),
  ],
  'threat' => [
    'label' => 'تهدید و آسیب',
    'red' => $list('خودتو بکش، برو بمیر، kill yourself، kys'),
    'yellow' => $list('آدرستو دارم'),
    'mild' => $list('می‌کشمت، سرتو می‌برم، بمیر، i will kill you'),
  ],
  'latin' => [
    'label' => 'فینگلیش و انگلیسی',
    'red' => $list('kiri، kiram، kir too، koskesh، kosskesh، kosnanat، kos nanat، koskhol، kosesher، kossher، jende، jendeh، madarjende، madar ghahbe، kharkosde، jakesh، dayus، dayoos، ghoromsagh، kooni، koondeh، gaeidam، gayidam، siktir، lashi، fuck، fucker، fucking، fucked، motherfucker، asshole، bullshit، cunt، twat، pussy، bitch، slut، whore، skank، dickhead، cocksucker، wanker، blowjob، handjob، cumshot، jizz، porn، pornhub، milf'),
    'yellow' => $list('kir، kos، kun، koon، goh، shit، ass، dick، cock، cum، hoe، rape، nude، dildo'),
    'mild' => $list('bisharaf، pedarsag، haroomzade، haramzade، bishoor، ahmagh، oskol، bastard، damn، crap، idiot، moron، stupid، loser'),
  ],
  // Phrases that are never a problem, even though they contain an entry from above.
  'allow' => [
    'label' => 'استثناها',
    'red' => $list('هیچ کس، هر کس، همه کس، آن کس، این کس، یک کس، چه کس، به کس، بی کس، کون و مکان، گه گاه، گه گاهی، گه گدار، علف هرزه، حماسی، اسکلت، نفهمم، نفهمی، مرگ بر اثر، moby dick'),
    'yellow' => [],
    'mild' => [],
  ],
];
