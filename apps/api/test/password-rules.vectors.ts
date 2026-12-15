// Same table in apps/web/src/landing/passwordRules.test.ts: the two copies of the rule must agree.
export const REJECT: Array<[string, string]> = [
  ['aaaaaaaaaaaa', 'few_distinct'],
  ['121212121212', 'few_distinct'],
  ['abababababab', 'few_distinct'],
  ['123456789012', 'sequence'],
  ['abcdefghijkl', 'sequence'],
  ['zyxwvutsrqpo', 'sequence'],
  ['qwertyuiopas', 'keyboard'],
  ['asdfghjkl123', 'keyboard'],
  ['Password123456', 'common_word'],
  ['passwordpassword', 'common_word'],
  ['DavraBox-2026!', 'common_word'],
  ['SamMeet-2026!', 'common_word'],
  ['Admin_Test_2026', 'common_word'],
  ['Parol-Parol-12', 'common_word'],
];
export const ACCEPT = ['Vector-Accept-2026!ok', 'correct horse battery staple', 'Tx9#mQ2$vL7!pZ', 'blue-river-seven-lamps', 'Samarqand-Registon-1420', 'N7k!pR4tYw0z'];
