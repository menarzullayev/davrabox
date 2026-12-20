// English strings of i18n-e2ee.ts, loaded only when that language is chosen (see loadLang in i18n.ts).
import type { e2eeUz } from './i18n-e2ee';

export const e2eeEn: Record<keyof typeof e2eeUz, string> = {
  e2eeToggle: 'End-to-end encryption (E2EE)',
  e2eeToggleHint:
    'Video, audio and chat open only with the key in the link; the server cannot see them. File sharing is turned off (a recording can only be made in a participant’s own browser), and your organisation admin cannot see the content either. It cannot be changed later.',
  e2eeBadge: 'E2EE',
  e2eeBadgeHint: 'This meeting is end-to-end encrypted',
  e2eeBadgePending: 'End-to-end encryption is starting — not confirmed yet',
  e2eeRowBadge: 'Encrypted',
  e2eeAnnOn: 'End-to-end encryption is on',
  e2eeCodeTitle: 'Security code',
  e2eeCodeWait: 'Working it out…',
  e2eeCodeHint: 'Everyone in the meeting must see the same code. Compare it out loud; if anyone sees a different one, someone is in the middle: stop the meeting. The code changes when someone joins or leaves.',
  e2eePlain: 'Not encrypted',
  e2eePlainHint: 'This meeting is not end-to-end encrypted: the server can see video, audio and messages',
  e2eeMismatchHint:
    'The server says this meeting is not encrypted, but your link has a key, so it is encrypted anyway. People who joined without the key cannot see or hear you. Tell your administrator.',
  e2eeLinkTitle: 'Link to the encrypted meeting',
  e2eeLinkLead:
    'The key is the part of the link after the # sign and is never sent to any server. Share the link only over a channel you trust: everyone who has it can open the meeting.',
  e2eeLinkLabel: 'Full link (with the key)',
  e2eeLinkCopy: 'Copy link',
  e2eeLinkCopied: 'Copied',
  e2eeLinkClose: 'Done',
  e2eeGateTitle: 'This meeting is encrypted',
  e2eeGateBody:
    'You need the full link with the key to enter. Without it video and audio cannot be decrypted, so we did not connect. Ask the organiser for the full link and paste it below.',
  e2eeGateLabel: 'Full link or key',
  e2eeGateSubmit: 'Use this key and join',
  e2eeGateInvalid: 'No valid key was found in that text. The link must contain k=… after the # sign.',
  e2eeGateLeave: 'Leave',
  e2eeUnsupported: 'Your browser does not support encrypted meetings. Use a current version of Chrome, Edge, Firefox or Safari.',
  e2eeWrongKey: 'Some participants’ video and audio could not be decrypted. The key may be wrong or out of date: ask the organiser for a new link.',
  e2eeNoFiles: 'File sharing is turned off in an encrypted meeting: files would pass through the server.',
};
