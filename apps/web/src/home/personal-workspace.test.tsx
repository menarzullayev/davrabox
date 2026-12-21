// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiError, type OrgMembership } from '../api';
import { isActiveOrgAdmin, isActivePersonal } from '../admin/helpers';
import { appErrorKey } from '../errors';
import { dictionaries } from '../i18n';
import { OrgSwitcher } from '../shell/OrgSwitcher';
import { optionValues } from '../ui/testing';
import { GuestModeSelect, guestModeChoices } from './GuestModeSelect';

// Personal accounts (owner decision 2026-12-22): a personal workspace has no organisation screens and its meetings are
// always for everyone; organisation members choose "only my organisation" or "everyone".
const en = dictionaries.en;
afterEach(cleanup);

const org = (o: Partial<OrgMembership>): OrgMembership => ({ orgId: 'o', slug: 's', name: 'Acme', role: 'member', disabled: false, active: false, ...o });

describe('personal workspace in the web app', () => {
  it('is recognised from the organisation list; its member is never an organisation admin', () => {
    expect(isActivePersonal([org({ active: true, kind: 'personal' })])).toBe(true);
    expect(isActivePersonal([org({ active: true, kind: 'organization' }), org({ slug: 'me', kind: 'personal' })])).toBe(false);
    expect(isActivePersonal(undefined)).toBe(false);
    expect(isActiveOrgAdmin([org({ active: true, role: 'org_admin', kind: 'personal' })])).toBe(false);
    expect(isActiveOrgAdmin([org({ active: true, role: 'org_admin' })])).toBe(true);
  });

  it('"only my organisation" is not offered in a personal workspace', () => {
    expect(guestModeChoices('open', undefined, true)).toEqual(['waiting_room', 'open']);
    expect(guestModeChoices('open')).toEqual(['off', 'waiting_room', 'open']);
  });

  it('organisation members see the visibility wording: only my organisation / everyone', () => {
    render(<GuestModeSelect lang="en" value="off" max="waiting_room" onChange={() => undefined} />);
    expect(screen.getByTestId('guest-mode').textContent).toContain(en.hNewGuestsOff);
    expect(optionValues(screen.getByTestId('guest-mode'))).toEqual(['off', 'waiting_room']);
    expect(en.hNewGuestsOff).toBe('Only my organisation');
    cleanup();
    render(<GuestModeSelect lang="en" value="waiting_room" max="open" personal onChange={() => undefined} />);
    expect(optionValues(screen.getByTestId('guest-mode'))).toEqual(['waiting_room', 'open']);
  });

  it('the switcher shows the personal workspace as "Personal account", never its internal name', () => {
    render(<OrgSwitcher lang="en" orgs={[org({ slug: 'ali-2', name: 'Ali', kind: 'personal', active: true }), org({ slug: 'acme', name: 'Acme' })]} />);
    const trigger = screen.getByTestId('org-switcher');
    expect(trigger.textContent).toContain(en.orgPersonal);
    expect(trigger.textContent).not.toContain('Ali');
  });

  it('an "only my organisation" refusal has its own message', () => {
    expect(appErrorKey(new ApiError(403, 'this meeting is only for members of its organisation', 'org_only'))).toBe('errOrgOnly');
    for (const l of ['uz', 'en', 'ru'] as const) expect(dictionaries[l].errOrgOnly).toBeTruthy();
  });
});
