import { useId } from 'react';
import { ArrowUpRight, Minus, Plus, Ticket } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import type { GameType } from '@/config/game';
import { COUPON_MODES, DEFAULT_BUDGET_KR, MAX_COUPON_BUDGET_KR, V85_STAKES, type CouponMode, type CouponPlan, type CouponStake } from '../utils/couponPlan';
import { parseCouponBudget } from '../utils/couponInputs';

interface Props {
  gameType: GameType;
  plan: CouponPlan;
  budget: string;
  stake: CouponStake;
  restrictSingles: boolean;
  mode: CouponMode;
  activeRaceId?: string;
  onRaceSelect?: (raceId: string) => void;
  onBudgetChange: (value: string) => void;
  onStakeChange: (value: CouponStake) => void;
  onRestrictionChange: (value: boolean) => void;
  onModeChange: (value: CouponMode) => void;
}

const money = (value: number, minimumFractionDigits = 0) => value.toLocaleString('sv-SE', { minimumFractionDigits, maximumFractionDigits: 2 });
const unavailable: Record<Exclude<CouponPlan['status'], 'ready'>, string> = {
  incomplete: 'Ingen komplett kupong: analys saknas eller startfältet är ofullständigt.',
  infeasible: 'Ingen kupong ryms inom budgeten med valda spikvillkor.',
  'invalid-budget': 'Ange en budget mellan 0,01 och 10 000 kr, med högst två decimaler.',
  'invalid-stake': 'Den valda insatsen gäller inte denna spelform.',
  unsupported: 'Kupong saknas för denna spelform.',
  'no-market': 'Vinnarodds eller streck saknas för minst en häst, så utdelningen kan inte vägas in. Välj Träffchans eller analysera igen.',
};

const modeLabels: Record<CouponMode, { label: string; hint: string }> = {
  hit: { label: 'Träffchans', hint: 'Störst chans till alla rätt enligt modellen.' },
  balanced: { label: 'Balans', hint: 'Högre väntad utdelning med minst halva träffchansen. Överstreckade hästar kan få ge plats.' },
  value: { label: 'Värde', hint: 'Högst väntad utdelning med minst en fjärdedel av träffchansen. Större svängningar.' },
};
const decimal = (value: number) => value.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function CouponSummary({ gameType, plan, budget, stake, restrictSingles, mode, activeRaceId, onRaceSelect,
  onBudgetChange, onStakeChange, onRestrictionChange, onModeChange }: Props) {
  const id = useId();
  if (plan.status === 'unsupported') return null;
  const amount = parseCouponBudget(budget);
  const adjust = (delta: number) => onBudgetChange(String(Math.min(MAX_COUPON_BUDGET_KR,
    Math.max(0.5, (Number.isFinite(amount) ? amount : DEFAULT_BUDGET_KR) + delta))));
  return (
    <section aria-label="Kupong" className="min-w-0 border-y border-border py-4 lg:border-y-0 lg:border-r lg:pr-6 space-y-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Ticket className="h-4 w-4 text-primary" aria-hidden="true" /> Kupong
        </h2>
        <span className="text-xs font-medium text-muted-foreground">{gameType} · matematiskt</span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-4">
        <div className="space-y-1.5">
          <label className="text-xs font-medium" htmlFor={`${id}-budget`}>Budget (kr)</label>
          <div className="flex items-center gap-1.5">
            <Button type="button" variant="outline" size="icon" className="h-11 w-11 shrink-0" aria-label="Minska budget med 50 kr"
              title="Minska budget med 50 kr" disabled={amount <= 0.5} onClick={() => adjust(-50)}><Minus className="h-4 w-4" /></Button>
            <Input id={`${id}-budget`} data-testid="coupon-budget" className="min-w-0 h-11 text-center num"
              type="text" inputMode="decimal" autoComplete="off" value={budget}
              onChange={event => onBudgetChange(event.target.value)}
              aria-invalid={plan.status === 'invalid-budget'} aria-describedby={plan.status === 'invalid-budget' ? `${id}-error` : undefined} />
            <Button type="button" variant="outline" size="icon" className="h-11 w-11 shrink-0" aria-label="Öka budget med 50 kr"
              title="Öka budget med 50 kr" disabled={amount >= MAX_COUPON_BUDGET_KR} onClick={() => adjust(50)}><Plus className="h-4 w-4" /></Button>
          </div>
        </div>
        {gameType === 'V85' ? (
          <fieldset className="min-w-0">
            <legend className="text-xs font-medium mb-1.5">Insats och utdelningsandel</legend>
            <div className="grid grid-cols-4 rounded-md border border-input p-0.5 gap-0.5">
              {V85_STAKES.map(value => (
                <label key={value} className="min-w-0 cursor-pointer">
                  <input type="radio" name={`${id}-stake`} value={value} checked={stake === value}
                    onChange={() => onStakeChange(value)} className="peer sr-only" aria-label={`Insats ${Math.round(value * 100)} %`} />
                  <span className="flex h-10 items-center justify-center rounded text-sm num font-medium text-muted-foreground peer-checked:bg-primary peer-checked:text-primary-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2">
                    {Math.round(value * 100)} %
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        ) : (
          <div className="text-xs text-muted-foreground self-end pb-1">
            <div className="font-medium text-foreground">Ordinarie insats</div>
            <div className="mt-1">Sänkt insats gäller bara V85. Budgeten är valfri.</div>
          </div>
        )}
      </div>
      <fieldset className="min-w-0">
        <legend className="text-xs font-medium mb-1.5">Kupongmål</legend>
        <div className="grid grid-cols-3 rounded-md border border-input p-0.5 gap-0.5">
          {COUPON_MODES.map(value => (
            <label key={value} className="min-w-0 cursor-pointer">
              <input type="radio" name={`${id}-mode`} value={value} checked={mode === value}
                onChange={() => onModeChange(value)} className="peer sr-only" aria-label={`Kupongmål ${modeLabels[value].label}`}
                aria-describedby={`${id}-mode-hint`} />
              <span className="flex h-10 items-center justify-center rounded px-1 text-sm font-medium text-muted-foreground peer-checked:bg-primary peer-checked:text-primary-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2">
                {modeLabels[value].label}
              </span>
            </label>
          ))}
        </div>
        <p id={`${id}-mode-hint`} className="mt-1.5 text-xs text-muted-foreground">{modeLabels[mode].hint}</p>
      </fieldset>
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={`${id}-singles`} className="inline-flex min-h-11 flex-col justify-center text-sm cursor-pointer">
          Begränsa spikar
          <span className="text-xs text-muted-foreground">Bara vid odds högst 2,00</span>
        </label>
        <Switch id={`${id}-singles`} data-testid="coupon-singles" checked={restrictSingles} onCheckedChange={onRestrictionChange} />
      </div>
      {plan.status !== 'ready' ? (
        <p id={`${id}-error`} role="status" className="border-l-2 border-warning pl-3 text-sm text-muted-foreground">{unavailable[plan.status]}</p>
      ) : (
        <>
          <div aria-live="polite" className="border-y border-border py-3 space-y-3">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-xs text-muted-foreground">Systemkostnad</span>
              <strong data-testid="coupon-cost" className="num text-xl">{money(plan.costKr)} <span className="text-sm font-normal">kr</span></strong>
            </div>
            <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground num">
              <span><span data-testid="coupon-rows">{plan.rows.toLocaleString('sv-SE')}</span> rader</span>
              <span>{money(plan.rowCostKr, 2)} kr/rad</span>
            </div>
            <div className="space-y-1 text-xs">
              <strong data-testid="coupon-shape" className="num break-all text-sm font-medium">{plan.counts.join('-')}</strong>
              <div className="text-muted-foreground">
                Modellskattning, {plan.counts.length} rätt: {(100 * plan.predictedAllCorrect).toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %
                <span className="block text-[11px]">Inte verifierad live</span>
              </div>
              {plan.valueIndex !== undefined && (
                <div className="text-muted-foreground">
                  Värde: <strong data-testid="coupon-value-per-leg" className="num font-medium text-foreground">{decimal(Math.pow(plan.valueIndex, 1 / plan.counts.length))}</strong> per avd
                  {' · '}<strong data-testid="coupon-value-index" className="num font-medium text-foreground">{decimal(plan.valueIndex)}</strong> hela raden
                  <span className="block text-[11px]">Väntad utdelning för {plan.counts.length} rätt mot spelarnas snittrad (1,00), prissatt med vinnaroddsen. Före avdrag, inte verifierad.</span>
                </div>
              )}
            </div>
          </div>
          {stake < 1 && <p className="text-xs text-muted-foreground">
            {Math.round(stake * 100)} % av ordinarie utdelning. Högst {plan.rowLimit.toLocaleString('sv-SE')} rader. Utan Boost.
          </p>}
          <ol aria-label="Valda startnummer" className="grid grid-cols-2 lg:grid-cols-1 gap-x-4">
            {plan.selections.map((leg, index) => (
              <li key={leg.raceId} className="min-w-0 border-b border-border/70">
                <button type="button" onClick={() => onRaceSelect?.(leg.raceId)} aria-label={`Visa avdelning ${index + 1}`}
                  aria-current={activeRaceId === leg.raceId ? 'true' : undefined}
                  className="group flex w-full min-h-12 items-center gap-2 py-2 text-left rounded-sm hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <span className="w-9 shrink-0 whitespace-nowrap text-xs text-muted-foreground">Avd {index + 1}</span>
                  <span className="flex-1 min-w-0 num text-sm font-medium break-words">{[...leg.numbers].sort((a, b) => a - b).join(', ')}</span>
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground group-aria-[current=true]:text-primary" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}
