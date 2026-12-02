import { Badge, IconShieldCheck } from '../ui';
import type { Lang } from '../i18n';
import type { PlanSummary } from './logic';
import { tx } from './text';
import { PhoneFold } from './PhoneFold';
import { CONTACT_EMAIL } from '../brand/contact';

/** Where "Upgrade / Contact us" leads: the pricing section of the landing page (owner decision 5; no promo carousel). */
export const PRICING_HREF = '/#pricing';

/** "Plan & Limits": what the free trial of the organization allows and how long it lasts. Only rendered for trial organizations. */
/** `canManage`: only an organization administrator can change the plan, so only they get "Upgrade / Contact us" (decision 34). */
export function PlanPanel({ lang, plan, canManage = true }: { lang: Lang; plan: PlanSummary; canManage?: boolean }) {
  return (
    <section className="hm-card hm-plan" aria-labelledby="hm-plan-h" data-testid="plan-panel">
      <PhoneFold
        title={tx(lang, 'hPlanTitle')}
        testId="plan-fold"
        extra={
          <Badge tone={plan.expired ? 'danger' : 'gold'}>
            <IconShieldCheck size={12} />
            {tx(lang, plan.expired ? 'hPlanEnded' : 'hPlanTrial')}
          </Badge>
        }
      >
      <div className="hm-plan__head">
        <h2 className="hm-card__title" id="hm-plan-h">
          {tx(lang, 'hPlanTitle')}
        </h2>
        <Badge tone={plan.expired ? 'danger' : 'gold'}>
          <IconShieldCheck size={12} />
          {tx(lang, plan.expired ? 'hPlanEnded' : 'hPlanTrial')}
        </Badge>
      </div>
      <dl className="hm-plan__list">
        <div className="hm-plan__item" data-testid="plan-days">
          <dt>{tx(lang, 'hPlanDaysLeft')}</dt>
          <dd className="dx-tabular">{plan.daysLeft}</dd>
        </div>
        {plan.maxParticipants ? (
          <div className="hm-plan__item" data-testid="plan-participants">
            <dt>{tx(lang, 'hPlanParticipants')}</dt>
            <dd className="dx-tabular">{plan.maxParticipants}</dd>
          </div>
        ) : null}
        {plan.maxMinutes ? (
          <div className="hm-plan__item" data-testid="plan-minutes">
            <dt>{tx(lang, 'hPlanMinutes')}</dt>
            <dd className="dx-tabular">{tx(lang, 'hPlanMin', { n: plan.maxMinutes })}</dd>
          </div>
        ) : null}
      </dl>
      {canManage ? (
      <div className="hm-plan__foot">
        <a className="dx-btn" data-variant="highlight" data-size="md" href={PRICING_HREF} data-testid="plan-upgrade">
          <span className="dx-btn__label">{tx(lang, 'plUpgrade')}</span>
        </a>
        <a className="dx-btn" data-variant="ghost" data-size="md" href={`mailto:${CONTACT_EMAIL}`} data-testid="plan-contact">
          <span className="dx-btn__label">{tx(lang, 'plContact')}</span>
        </a>
      </div>
      ) : null}
      </PhoneFold>
    </section>
  );
}
