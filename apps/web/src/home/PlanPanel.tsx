import { Card, Badge, ButtonLink, IconShieldCheck } from '../ui';
import type { Lang } from '../i18n';
import type { PlanSummary } from './logic';
import { tx } from './text';
import { PhoneFold } from './PhoneFold';
import { CONTACT_EMAIL } from '../brand/contact';

/** Where "Upgrade / Contact us" leads: the pricing section of the landing page (owner decision 5; no promo carousel). */
export const PRICING_HREF = '/#pricing';

function PlanBadge({ lang, plan }: { lang: Lang; plan: PlanSummary }) {
  const tone = plan.kind === 'expired' ? 'danger' : plan.kind === 'unlimited' ? 'success' : plan.kind === 'standard' ? 'neutral' : 'gold';
  const key = plan.kind === 'expired' ? 'hPlanEnded' : plan.kind === 'unlimited' ? 'hPlanNoTrial' : plan.kind === 'standard' ? 'hPlanStandard' : 'hPlanTrial';
  return (
    <Badge tone={tone} data-testid="plan-badge">
      <IconShieldCheck size={12} />
      {tx(lang, key)}
    </Badge>
  );
}

/** "Plan & Limits": what the organization's plan allows. A trial shows its days and limits; an organization without a trial shows "Unlimited". */
/** A limit that is not set (NULL) reads "Unlimited", never 0 or an empty cell; "Days left" only exists while a trial runs. */
/** `canManage`: only an organization administrator can change the plan, so only they get "Upgrade / Contact us" (decision 34). */
export function PlanPanel({ lang, plan, canManage = true }: { lang: Lang; plan: PlanSummary; canManage?: boolean }) {
  const unlimited = tx(lang, 'hPlanUnlimited');
  return (
    <Card as="section" className="hm-plan" aria-labelledby="hm-plan-h" data-testid="plan-panel" data-kind={plan.kind}>
      <PhoneFold title={tx(lang, 'hPlanTitle')} testId="plan-fold" extra={<PlanBadge lang={lang} plan={plan} />}>
        <div className="hm-plan__head">
          <h2 className="hm-card__title" id="hm-plan-h">
            {tx(lang, 'hPlanTitle')}
          </h2>
          <PlanBadge lang={lang} plan={plan} />
        </div>
        <dl className="hm-plan__list">
          {plan.kind === 'trial' && plan.daysLeft !== null ? (
            <div className="hm-plan__item" data-testid="plan-days">
              <dt>{tx(lang, 'hPlanDaysLeft')}</dt>
              <dd className="dx-tabular">{plan.daysLeft}</dd>
            </div>
          ) : null}
          <div className="hm-plan__item" data-testid="plan-participants">
            <dt>{tx(lang, 'hPlanParticipants')}</dt>
            <dd className="dx-tabular" data-unlimited={plan.maxParticipants === null ? '' : undefined}>
              {plan.maxParticipants ?? unlimited}
            </dd>
          </div>
          <div className="hm-plan__item" data-testid="plan-minutes">
            <dt>{tx(lang, 'hPlanMinutes')}</dt>
            <dd className="dx-tabular" data-unlimited={plan.maxMinutes === null ? '' : undefined}>
              {plan.maxMinutes ? tx(lang, 'hPlanMin', { n: plan.maxMinutes }) : unlimited}
            </dd>
          </div>
        </dl>
        {/* Nothing to upgrade on an organization without limits. */}
        {canManage && plan.kind !== 'unlimited' ? (
          <div className="hm-plan__foot">
            <ButtonLink variant="highlight" size="sm" href={PRICING_HREF} data-testid="plan-upgrade">
              {tx(lang, 'plUpgrade')}
            </ButtonLink>
            <ButtonLink variant="secondary" size="sm" href={`mailto:${CONTACT_EMAIL}`} data-testid="plan-contact">
              {tx(lang, 'plContact')}
            </ButtonLink>
          </div>
        ) : null}
      </PhoneFold>
    </Card>
  );
}
