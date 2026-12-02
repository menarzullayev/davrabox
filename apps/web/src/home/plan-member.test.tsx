// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PlanPanel } from './PlanPanel';
import type { PlanSummary } from './logic';

const plan: PlanSummary = { daysLeft: 7, expired: false, maxParticipants: 10, maxMinutes: 30 };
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
