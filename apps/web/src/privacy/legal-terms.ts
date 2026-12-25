import { PRIVACY_CONTACT, type LegalTexts } from './legal-types';

// Terms of use, plain language.
export const TERMS_TEXT: LegalTexts = {
  en: {
    title: 'Terms of use',
    updated: 'Updated 25 December 2026',
    sections: [
      {
        id: 'service',
        heading: 'The service',
        paragraphs: [
          'SamMeet lets people and organisations hold video meetings, share files in a meeting and record it on the recorder’s own computer, and lets organisations keep employee attendance. The operator of the service (name, legal form and address: to be confirmed) is called “we” here.',
          'The service is in a pilot. It is provided as it is, without a promise of uninterrupted availability. The data is backed up every day and backups are kept for 14 days; still keep your own copy of anything you cannot lose.',
        ],
      },
      {
        id: 'accounts',
        heading: 'Accounts and organisations',
        items: [
          'Anyone can open a free personal account on the sign-up page. An organisation account is opened only by the SamMeet platform administrator; its employees are added by the organisation\'s administrators. An account of an organisation belongs to that organisation: its administrators decide who has an account, their role and the organisation\'s settings, and can see the security log and export or erase the data of their members.',
          'Keep your sign-in details to yourself. You are responsible for what happens under your account.',
          'A personal account is free and has no end date. Its meetings have the limits shown on the home page (up to 100 participants and 60 minutes per meeting). One email address can open one personal account.',
        ],
      },
      {
        id: 'use',
        heading: 'Acceptable use',
        items: [
          'Do not use SamMeet for anything unlawful, to harass people, to send malware, or to attack or overload the service.',
          'Do not try to get into other organisations\' data or to get around limits or security.',
          'Files are scanned for malware; a file that is rejected is not stored.',
        ],
      },
      {
        id: 'meetings',
        heading: 'Meetings, recordings and what you share',
        items: [
          'You remain responsible for what you say, show and share in a meeting.',
          'A meeting can be recorded by the people the host allows. The recording is made in the recorder’s browser and saved on their own device; SamMeet does not store it. Everyone in the meeting sees who is recording. If you do not agree to be recorded, leave the meeting. Whoever records must make sure they are allowed to and must follow the rules that apply to them.',
          'New meetings are end-to-end encrypted automatically. The server cannot read their content, and files cannot be sent in them. For an older meeting whose link carries a key, we cannot recover a lost key.',
        ],
      },
      {
        id: 'data',
        heading: 'Your data',
        paragraphs: ['What we do with personal data is described in the privacy notice. You keep your rights over what you upload. You give us the permission needed to store, transmit and show it to the people you choose, only to run the service.'],
      },
      {
        id: 'liability',
        heading: 'Liability and warranties',
        paragraphs: ['The limits of our liability, warranty wording and any service-level terms are set out by the operator. Nothing in these terms limits rights that the law does not allow to be limited.'],
      },
      {
        id: 'ending',
        heading: 'Ending',
        paragraphs: ['You can stop using SamMeet at any time and ask for your account to be erased. We may suspend an account that breaks these terms or puts the service or other people at risk.'],
      },
      {
        id: 'law',
        heading: 'Governing law and contact',
        paragraphs: [
          'Governing law and the way disputes are settled: to be confirmed (the law of the Republic of Uzbekistan is intended).',
          `Contact: ${PRIVACY_CONTACT}.`,
          'We may change these terms. If a change matters to you we will say so on this page and in the app before it applies.',
        ],
      },
    ],
  },
  ru: {
    title: 'Условия использования',
    updated: 'Обновлено 25 декабря 2026 г.',
    sections: [
      {
        id: 'service',
        heading: 'Сервис',
        paragraphs: [
          'SamMeet позволяет людям и организациям проводить видеовстречи, делиться файлами во встрече и записывать её на компьютер того, кто записывает, а организациям — вести учёт посещаемости сотрудников. Оператор сервиса (наименование, организационно-правовая форма и адрес уточняются) далее называется «мы».',
          'Сервис работает в режиме пилота. Он предоставляется «как есть», без обещания бесперебойной доступности. Данные ежедневно копируются, резервные копии хранятся 14 дней; всё же храните свою копию того, что нельзя потерять.',
        ],
      },
      {
        id: 'accounts',
        heading: 'Аккаунты и организации',
        items: [
          'Бесплатный личный аккаунт может открыть любой на странице регистрации. Аккаунт организации открывает только администратор платформы SamMeet, а сотрудников добавляют администраторы организации. Аккаунт организации принадлежит этой организации: её администраторы решают, у кого есть аккаунт, какая у него роль и какие настройки у организации; они видят журнал безопасности и могут выгрузить или удалить данные своих участников.',
          'Не передавайте свои данные для входа. Вы отвечаете за то, что происходит под вашим аккаунтом.',
          'Личный аккаунт бесплатен и бессрочен. Для его встреч действуют ограничения, указанные на главной странице (до 100 участников и 60 минут на встречу). На один email открывается один личный аккаунт.',
        ],
      },
      {
        id: 'use',
        heading: 'Допустимое использование',
        items: [
          'Не используйте SamMeet для незаконных целей, для преследования людей, рассылки вредоносных программ, а также для атак на сервис и его перегрузки.',
          'Не пытайтесь получить доступ к данным других организаций и обойти ограничения или защиту.',
          'Файлы проверяются на вредоносное ПО; отклонённый файл не сохраняется.',
        ],
      },
      {
        id: 'meetings',
        heading: 'Встречи, записи и то, чем вы делитесь',
        items: [
          'Вы отвечаете за то, что говорите, показываете и передаёте во встрече.',
          'Встречу могут записывать те, кому разрешил организатор. Запись делается в браузере записывающего и сохраняется на его устройстве; SamMeet её не хранит. Все участники видят, кто записывает. Если вы не согласны на запись, покиньте встречу. Тот, кто записывает, должен убедиться, что вправе это делать, и соблюдать применимые к нему правила.',
          'Новые встречи автоматически защищены сквозным шифрованием. Сервер не может прочитать их содержимое, отправка файлов в них недоступна. Для прежних встреч с ключом в ссылке потерянный ключ мы восстановить не можем.',
        ],
      },
      {
        id: 'data',
        heading: 'Ваши данные',
        paragraphs: ['Что мы делаем с персональными данными, описано в уведомлении о конфиденциальности. Права на загруженное вами остаются за вами. Вы даёте нам разрешение, необходимое, чтобы хранить, передавать и показывать это выбранным вами людям, и только для работы сервиса.'],
      },
      {
        id: 'liability',
        heading: 'Ответственность и гарантии',
        paragraphs: ['Пределы нашей ответственности, формулировки гарантий и условия уровня сервиса определяются оператором. Ничто в этих условиях не ограничивает права, которые закон не позволяет ограничивать.'],
      },
      {
        id: 'ending',
        heading: 'Прекращение',
        paragraphs: ['Вы можете в любой момент перестать пользоваться SamMeet и попросить удалить аккаунт. Мы можем приостановить аккаунт, нарушающий эти условия или создающий риск для сервиса или других людей.'],
      },
      {
        id: 'law',
        heading: 'Применимое право и контакты',
        paragraphs: [
          'Применимое право и порядок разрешения споров: уточняются (предполагается право Республики Узбекистан).',
          `Контакт: ${PRIVACY_CONTACT}.`,
          'Мы можем изменить эти условия. Если изменение существенно для вас, мы сообщим об этом на этой странице и в приложении до вступления в силу.',
        ],
      },
    ],
  },
  uz: {
    title: 'Foydalanish shartlari',
    updated: '2026-yil 25-dekabrda yangilangan',
    sections: [
      {
        id: 'service',
        heading: 'Xizmat',
        paragraphs: [
          'SamMeet odamlar va tashkilotlarga video uchrashuvlar o‘tkazish, uchrashuvda fayl ulashish va uni yozib olayotgan odamning o‘z kompyuteriga yozib olish, tashkilotlarga esa xodimlar davomatini yuritish imkonini beradi. Xizmat operatori (nomi, tashkiliy-huquqiy shakli va manzili aniqlanadi) bu yerda «biz» deb ataladi.',
          'Xizmat pilot rejimida ishlamoqda. U «borligicha» taqdim etiladi, uzluksiz ishlashga va’da berilmaydi. Ma’lumotlarning zaxira nusxasi har kuni olinadi va 14 kun saqlanadi; baribir yo‘qotib bo‘lmaydigan narsaning o‘z nusxasini saqlang.',
        ],
      },
      {
        id: 'accounts',
        heading: 'Hisoblar va tashkilotlar',
        items: [
          'Bepul shaxsiy hisobni ro‘yxatdan o‘tish sahifasida istalgan kishi ochadi. Tashkilot hisobini faqat SamMeet platforma administratori ochadi, xodimlarni esa tashkilot administratorlari qo‘shadi. Tashkilot hisobi shu tashkilotga tegishli: uning administratorlari kimda hisob borligini, uning rolini va tashkilot sozlamalarini hal qiladi; ular xavfsizlik jurnalini ko‘ra oladi va a’zolarining ma’lumotlarini yuklab olishi yoki o‘chirishi mumkin.',
          'Kirish ma’lumotlaringizni boshqalarga bermang. Hisobingiz ostida sodir bo‘lgan narsalar uchun siz javobgarsiz.',
          'Shaxsiy hisob bepul va muddatsiz. Undagi uchrashuvlarga bosh sahifada ko‘rsatilgan cheklovlar qo‘llanadi (bitta uchrashuvda 100 tagacha ishtirokchi va 60 daqiqagacha). Bitta email bilan bitta shaxsiy hisob ochiladi.',
        ],
      },
      {
        id: 'use',
        heading: 'Ruxsat etilgan foydalanish',
        items: [
          'SamMeet’dan qonunga xilof maqsadlarda, odamlarni ta’qib qilish, zararli dastur yuborish, shuningdek xizmatga hujum qilish yoki uni ortiqcha yuklash uchun foydalanmang.',
          'Boshqa tashkilotlar ma’lumotlariga kirishga yoki cheklov va himoyani aylanib o‘tishga urinmang.',
          'Fayllar zararli dasturga tekshiriladi; rad etilgan fayl saqlanmaydi.',
        ],
      },
      {
        id: 'meetings',
        heading: 'Uchrashuvlar, yozuvlar va siz ulashgan narsalar',
        items: [
          'Uchrashuvda aytgan, ko‘rsatgan va ulashgan narsalaringiz uchun siz javobgarsiz.',
          'Uchrashuvni tashkilotchi ruxsat bergan odamlar yozib olishi mumkin. Yozuv yozayotgan odamning brauzerida qilinadi va uning o‘z qurilmasida saqlanadi; SamMeet uni saqlamaydi. Uchrashuvdagi hamma kim yozayotganini ko‘radi. Yozib olinishga rozi bo‘lmasangiz, uchrashuvni tark eting. Yozib olayotgan odam bunga haqi borligiga ishonch hosil qilishi va o‘ziga tegishli qoidalarga amal qilishi shart.',
          'Yangi uchrashuvlar avtomatik uchidan-uchigacha shifrlanadi (E2EE). Server ularning mazmunini o‘qiy olmaydi, ularda fayl yuborib bo‘lmaydi. Havolasida kaliti bor eski uchrashuvning yo‘qolgan kalitini tiklay olmaymiz.',
        ],
      },
      {
        id: 'data',
        heading: 'Ma’lumotlaringiz',
        paragraphs: ['Shaxsiy ma’lumotlar bilan nima qilishimiz maxfiylik to‘g‘risidagi xabarnomada tasvirlangan. Yuklagan narsangizga bo‘lgan huquqlar o‘zingizda qoladi. Siz bizga uni saqlash, uzatish va siz tanlagan odamlarga ko‘rsatish uchun zarur ruxsatni berasiz, faqat xizmat ishlashi uchun.'],
      },
      {
        id: 'liability',
        heading: 'Javobgarlik va kafolatlar',
        paragraphs: ['Javobgarligimiz chegaralari, kafolat ifodalari va xizmat darajasi shartlari operator tomonidan belgilanadi. Ushbu shartlardagi hech narsa qonun cheklashga yo‘l qo‘ymaydigan huquqlarni cheklamaydi.'],
      },
      {
        id: 'ending',
        heading: 'Tugatish',
        paragraphs: ['SamMeet’dan istalgan vaqt foydalanishni to‘xtatib, hisobingizni o‘chirishni so‘rashingiz mumkin. Ushbu shartlarni buzgan yoki xizmat yoki boshqa odamlarga xavf tug‘diradigan hisobni to‘xtatib qo‘yishimiz mumkin.'],
      },
      {
        id: 'law',
        heading: 'Qo‘llaniladigan huquq va aloqa',
        paragraphs: [
          'Qo‘llaniladigan huquq va nizolarni hal etish tartibi: aniqlanadi (O‘zbekiston Respublikasi huquqi nazarda tutilmoqda).',
          `Aloqa: ${PRIVACY_CONTACT}.`,
          'Biz bu shartlarni o‘zgartirishimiz mumkin. O‘zgarish siz uchun muhim bo‘lsa, kuchga kirishidan oldin buni shu sahifada va ilovada ma’lum qilamiz.',
        ],
      },
    ],
  },
};
