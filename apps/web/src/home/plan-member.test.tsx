// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PlanPanel } from './PlanPanel';
import type { PlanSummary } from './logic';

const plan: PlanSummary = { kind: 'trial', daysLeft: 7, expired: false, maxParticipants: 10, maxMinutes: 30 };
afterEach(cleanup);

describe('Plan & Limits for members (decision 34)', () => {
  it('an administrator gets Upgrade and Contact us', () => {
    render(<PlanPanel lang="en" plan={plan} canManage />);
    expect(screen.getByTestId('plan-upgrade')).toBeTruthy();
    expect(screen.getByTestId('plan-contact')).toBeTruthy();
  });
  it('a member sees the limits but no buttons', () => {
    render(<PlanPanel lang="en" plan={plan} canManage={false} />);
    expect(screen.getByTestId('plan-panel').textContent).toContain('30');
    expect(screen.queryByTestId('plan-upgrade')).toBeNull();
    expect(screen.queryByTestId('plan-contact')).toBeNull();
  });
});

describe('Plan & Limits without limits (owner screenshot 2026-12-22)', () => {
  const unlimited: PlanSummary = { kind: 'unlimited', daysLeft: null, expired: false, maxParticipants: null, maxMinutes: null };
  it('shows "Unlimited" instead of 0 or an empty cell, no days left, no trial badge, nothing to upgrade', () => {
    render(<PlanPanel lang="uz" plan={unlimited} canManage />);
    expect(screen.queryByTestId('plan-days')).toBeNull();
    expect(screen.getByTestId('plan-participants').textContent).toContain('Cheksiz');
    expect(screen.getByTestId('plan-minutes').textContent).toContain('Cheksiz');
    const panel = screen.getByTestId('plan-panel').textContent ?? '';
    expect(panel).not.toContain('Sinov tugadi');
    expect(panel).not.toContain('Bepul sinov');
    expect(panel).not.toMatch(/\b0\b/);
    expect(screen.queryByTestId('plan-upgrade')).toBeNull();
  });
  it('a trial with one limit unset shows that one as "Unlimited"', () => {
    render(<PlanPanel lang="en" plan={{ ...plan, maxMinutes: null }} />);
    expect(screen.getByTestId('plan-participants').textContent).toContain('10');
    expect(screen.getByTestId('plan-minutes').textContent).toContain('Unlimited');
  });
  it('an ended trial says so once, without a "0 days left" row', () => {
    render(<PlanPanel lang="uz" plan={{ kind: 'expired', daysLeft: 0, expired: true, maxParticipants: 10, maxMinutes: 30 }} />);
    expect(screen.queryByTestId('plan-days')).toBeNull();
    expect(screen.getAllByTestId('plan-badge')[0]?.textContent).toContain('Sinov tugadi');
  });
});
