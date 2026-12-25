import { ApiError } from '../http';
import type { Lang } from '../i18n';
import { monthYearText } from '../ui/dates';

// Words of the attendance pages that the first load does not need: they load with the pages (HrViews.tsx).
const uz = {
  retry: 'Qayta urinish',
  withdrawn: 'qaytarib olingan',
  withdraw: 'Qaytarib olish',
  keep: 'Yo‘q, qolsin',
  mineTitle: 'So‘rov qaytarib olinsinmi?',
  mineAsk: '{what}: so‘rov ko‘rib chiqilmaydi. Keyin yangisini yuborish mumkin.',
  approved: 'Tasdiqlangan yo‘qliklar',
  noApproved: 'Qaytarib olsa bo‘ladigan yo‘qlik yo‘q.',
  backTitle: 'Yo‘qlik qaytarib olinsinmi?',
  backAsk: '{name}, {what}. Bu kunlar tabeldan olinadi va ta’til qoldig‘iga qaytadi.',
  done: 'So‘rov qaytarib olindi.',
  failed: 'Qaytarib olib bo‘lmadi. Qayta urinib ko‘ring.',
  answered: 'So‘rovga javob berilgan, uni endi qaytarib olib bo‘lmaydi.',
  hasOrder: 'Bu yo‘qlik buyruq bilan rasmiylashtirilgan. «Buyruqlar» sahifasida shu buyruqni bekor qiling.',
  closed: '{month} tabeli yopilgan. Avval administrator «Tabel» sahifasida shu oyni qayta ochsin.',
  badTime: 'Kelgan vaqt oxirgi 45 kun ichida va hozirdan oldin bo‘lishi kerak.',
  badDates: 'Yo‘qlik 45 kundan oldin boshlanmasin, 93 kundan uzun bo‘lmasin va bir yildan keyinga qolmasin.',
  tooMany: 'Javob kutayotgan so‘rovlaringiz juda ko‘p. Avval ularga javob berilsin yoki keraksizini qaytarib oling.',
  updated: 'Yangilandi {time}',
  endFirst: 'Tugash kuni boshlanish kunidan oldin.',
};
export type ReqKey = keyof typeof uz;
const ru: Record<ReqKey, string> = {
  retry: 'Повторить',
  withdrawn: 'отозван',
  withdraw: 'Отозвать',
  keep: 'Нет, оставить',
  mineTitle: 'Отозвать запрос?',
  mineAsk: '{what}: запрос не будет рассмотрен. Потом можно отправить новый.',
  approved: 'Одобренные отсутствия',
  noApproved: 'Нет отсутствий, которые можно отозвать.',
  backTitle: 'Отозвать отсутствие?',
  backAsk: '{name}, {what}. Эти дни уйдут из табеля и вернутся в остаток отпуска.',
  done: 'Запрос отозван.',
  failed: 'Не удалось отозвать. Попробуйте ещё раз.',
  answered: 'На запрос уже ответили, отозвать его нельзя.',
  hasOrder: 'Это отсутствие оформлено приказом. Отмените приказ на странице «Приказы».',
  closed: 'Табель за {month} закрыт. Сначала администратор должен открыть этот месяц на странице «Табель».',
  badTime: 'Время прихода должно быть в пределах последних 45 дней и не в будущем.',
  badDates: 'Отсутствие не может начинаться раньше чем 45 дней назад, длиться больше 93 дней или заканчиваться позже чем через год.',
  tooMany: 'Слишком много запросов без ответа. Дождитесь ответа или отзовите ненужные.',
  updated: 'Обновлено в {time}',
  endFirst: 'Дата окончания раньше даты начала.',
};
const en: Record<ReqKey, string> = {
  retry: 'Try again',
  withdrawn: 'withdrawn',
  withdraw: 'Withdraw',
  keep: 'No, keep it',
  mineTitle: 'Withdraw the request?',
  mineAsk: '{what}: nobody will review this request. You can send a new one later.',
  approved: 'Approved absences',
  noApproved: 'No absences that can be withdrawn.',
  backTitle: 'Withdraw the absence?',
  backAsk: '{name}, {what}. These days leave the timesheet and return to the leave balance.',
  done: 'Request withdrawn.',
  failed: 'Could not withdraw it. Please try again.',
  answered: 'The request has been answered and can no longer be withdrawn.',
  hasOrder: 'An order covers this absence. Cancel that order on the Orders page.',
  closed: 'The timesheet for {month} is closed. An administrator must reopen that month on the Timesheet page first.',
  badTime: 'The arrival time must be within the last 45 days and not in the future.',
  badDates: 'An absence cannot start more than 45 days ago, last longer than 93 days or end more than a year ahead.',
  tooMany: 'You have too many unanswered requests. Wait for an answer or withdraw the ones you do not need.',
  updated: 'Updated {time}',
  endFirst: 'The end date is before the start date.',
};
const DICT: Record<Lang, Record<ReqKey, string>> = { uz, ru, en };
export const rt = (lang: Lang, key: ReqKey, v: Record<string, string> = {}) => DICT[lang][key].replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? '');

const CODES: Record<string, ReqKey> = { has_order: 'hasOrder', already_decided: 'answered', bad_time: 'badTime', bad_dates: 'badDates', too_many_pending: 'tooMany' };
/** What the server refused, in words; null when it gave no reason we know. */
export function refusedText(e: unknown, lang: Lang): string | null {
  if (!(e instanceof ApiError) || !e.code) return null;
  if (e.code === 'month_closed') {
    const m = /^(\d{4})-(\d{2})$/u.exec(String(e.extra?.['month'] ?? ''));
    // Kept as the calendar month: no time zone may move it to the neighbouring one.
    return rt(lang, 'closed', { month: m ? monthYearText(lang, new Date(+m[1]!, +m[2]! - 1, 1)) : '' }).trim();
  }
  const key = CODES[e.code];
  return key ? rt(lang, key) : null;
}
