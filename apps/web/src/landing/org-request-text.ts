import type { Lang } from '../i18n';

/** Words of the organisation request form. Kept beside the form, not in the shared dictionaries: only its own chunk needs them. */
const uz = {
  title: 'Tashkilot uchun ariza',
  lead: 'Ma’lumotlaringizni qoldiring, o‘zimiz bog‘lanamiz.',
  org: 'Tashkilot nomi',
  name: 'Ismingiz',
  contact: 'Telefon yoki Telegram',
  contactHint: 'Masalan: +998 90 123 45 67 yoki @foydalanuvchi',
  employees: 'Xodimlar soni',
  send: 'Arizani yuborish',
  privacy: 'Ma’lumotlar faqat siz bilan bog‘lanish uchun ishlatiladi.',
  privacyLink: 'Maxfiylik siyosati',
  mail: 'Email orqali yozish',
  doneTitle: 'Ariza yuborildi',
  done: 'Rahmat. Ko‘rsatgan raqamingiz yoki Telegram orqali bog‘lanamiz.',
  close: 'Yopish',
  errOrg: 'Tashkilot nomini yozing.',
  errName: 'Ismingizni yozing.',
  errContact: 'Telefon raqami yoki @ bilan boshlanadigan Telegram nomini yozing.',
  errEmployees: 'Xodimlar sonini raqam bilan yozing.',
  errRate: 'Arizalar juda ko‘p yuborildi. Keyinroq urinib ko‘ring yoki email orqali yozing.',
  errSend: 'Ariza yuborilmadi. Qayta urinib ko‘ring yoki email orqali yozing.',
};
export type OrgRequestText = typeof uz;

const ru: OrgRequestText = {
  title: 'Заявка для организации',
  lead: 'Оставьте свои данные, и мы свяжемся с вами.',
  org: 'Название организации',
  name: 'Ваше имя',
  contact: 'Телефон или Telegram',
  contactHint: 'Например: +998 90 123 45 67 или @username',
  employees: 'Число сотрудников',
  send: 'Отправить заявку',
  privacy: 'Данные используются только для связи с вами.',
  privacyLink: 'Политика конфиденциальности',
  mail: 'Написать по email',
  doneTitle: 'Заявка отправлена',
  done: 'Спасибо. Мы свяжемся с вами по указанному номеру или в Telegram.',
  close: 'Закрыть',
  errOrg: 'Введите название организации.',
  errName: 'Введите своё имя.',
  errContact: 'Введите номер телефона или имя в Telegram, которое начинается с @.',
  errEmployees: 'Введите число сотрудников цифрами.',
  errRate: 'Отправлено слишком много заявок. Попробуйте позже или напишите по email.',
  errSend: 'Заявка не отправлена. Попробуйте ещё раз или напишите по email.',
};

const en: OrgRequestText = {
  title: 'Request for an organisation',
  lead: 'Leave your details and we will contact you.',
  org: 'Organisation name',
  name: 'Your name',
  contact: 'Phone or Telegram',
  contactHint: 'For example: +998 90 123 45 67 or @username',
  employees: 'Number of employees',
  send: 'Send the request',
  privacy: 'The details are used only to contact you.',
  privacyLink: 'Privacy notice',
  mail: 'Write an email',
  doneTitle: 'Request sent',
  done: 'Thank you. We will contact you on the number or Telegram name you gave.',
  close: 'Close',
  errOrg: 'Enter the organisation name.',
  errName: 'Enter your name.',
  errContact: 'Enter a phone number, or a Telegram name that starts with @.',
  errEmployees: 'Enter the number of employees in digits.',
  errRate: 'Too many requests were sent. Try again later or write an email.',
  errSend: 'The request was not sent. Try again or write an email.',
};

export const ORG_REQUEST_TEXT: Record<Lang, OrgRequestText> = { uz, ru, en };
