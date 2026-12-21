import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Gauge, ShieldAlert, TriangleAlert, WalletCards } from 'lucide-react';
import { useState } from 'react';
import toast from 'react-hot-toast';
import { Link } from 'react-router-dom';

import { EmptyState } from '../components/ui/EmptyState';
import { ErrorState, LoadingState } from '../components/ui/FeedbackStates';
import { PageHeader } from '../components/ui/PageHeader';
import { MonthTabs } from '../features/finance/components/MonthTabs';
import { financeService } from '../features/finance/financeService';
import { eurosInputToCents, formatCents } from '../features/finance/money';
import { useHousehold } from '../features/households/useHousehold';
import { useHouseholdDraftGuard } from '../features/households/useHouseholdDraftGuard';
import { invalidateBudgetQueries } from '../features/finance/invalidateBudgetQueries';
import { formatCivilDate, todayIso } from './expensePageUtils';

const today = todayIso;

const financialStatus = Object.freeze({
  ATTENTION: {
    description: 'Llega, pero con muy poco de sobra. Conviene vigilar los próximos vencimientos.',
    label: 'Va justo',
  },
  DEFICIT: {
    description: 'Lo que necesita la cuenta conjunta supera lo que tendrá. Puedes aportarlo ahora o repartirlo si no pone en riesgo ningún pago.',
    label: 'Falta dinero',
  },
  OK: {
    description: 'La cuenta conjunta cubre los pagos de este mes, lo atrasado y el ahorro para los pagos grandes.',
    label: 'Todo cubierto',
  },
  PAYMENT_RISK: {
    description: 'El próximo pago común supera el saldo simulado. Revisa el vencimiento y prepara una aportación a tiempo.',
    label: 'Riesgo de próximo pago',
  },
});

// Same calculation as "Preparar el mes", spelled out.
function FundingExplanation({ basis, currency, funding }) {
  const rows = [
    ['Pagos de este mes por pagar', basis?.pendingThisMonthCents],
    ['Atrasado de meses anteriores', basis?.overdueCents],
    ['Ahorro para pagos grandes (seguros, anuales…)', basis?.reserveForLaterCents],
  ].filter(([, cents]) => cents > 0);
  return (
    <dl className="mt-4 space-y-1.5 rounded-xl bg-surface-muted p-4 text-sm">
      {rows.map(([label, cents]) => (
        <div className="flex justify-between gap-3" key={label}><dt className="min-w-0">{label}</dt><dd className="shrink-0 tabular-nums">{formatCents(cents, currency)}</dd></div>
      ))}
      <div className="flex justify-between gap-3 border-t border-border pt-1.5 font-bold"><dt>Necesita la cuenta conjunta</dt><dd className="shrink-0 tabular-nums">{formatCents(funding.neededCents, currency)}</dd></div>
      <div className="flex justify-between gap-3"><dt className="min-w-0">Saldo</dt><dd className="shrink-0 tabular-nums">{formatCents(funding.balanceCents, currency)}</dd></div>
      {funding.pendingContributionCents > 0 ? <div className="flex justify-between gap-3"><dt className="min-w-0">+ Aportación del mes por transferir</dt><dd className="shrink-0 tabular-nums">{formatCents(funding.pendingContributionCents, currency)}</dd></div> : null}
      <div className="flex justify-between gap-3 border-t border-border pt-1.5 font-bold"><dt>Tendrá</dt><dd className="shrink-0 tabular-nums">{formatCents(funding.availableCents, currency)}</dd></div>
    </dl>
  );
}

function remainingDaysLabel(daysRemaining, overdue = false) {
  if (overdue) return 'Vencimiento superado';
  if (!Number.isInteger(daysRemaining)) return 'Días restantes no disponibles';
  if (daysRemaining === 0) return 'Vence hoy';
  if (daysRemaining === 1) return 'Queda 1 día';
  return `Quedan ${daysRemaining} días`;
}

export function SimulatorPage() {
  const { currentHousehold, isPending, isError, error, refetch } = useHousehold();
  if (isPending) return <LoadingState />;
  if (isError) return <ErrorState description={error?.message} onRetry={refetch} />;
  if (!currentHousehold) {
    return <EmptyState action={<Link className="font-bold text-brand-strong" to="/hogar">Crear hogar</Link>} description="El simulador necesita los gastos y el saldo de un hogar." icon={Gauge} title="No hay hogar seleccionado" />;
  }
  return <HouseholdSimulator currentHousehold={currentHousehold} key={currentHousehold.id} />;
}

function HouseholdSimulator({ currentHousehold }) {
  const householdId = currentHousehold.id;
  const [initialDate] = useState(today);
  const [date, setDate] = useState(today);
  const [appliedDate, setAppliedDate] = useState(today);
  const [balance, setBalance] = useState('');
  const [appliedBalance, setAppliedBalance] = useState(undefined);
  const [mode, setMode] = useState('RECOMMENDED');
  const [modeValue, setModeValue] = useState('');
  const queryClient = useQueryClient();
  const simulation = useQuery({
    queryKey: ['simulation', householdId, appliedDate, appliedBalance],
    queryFn: () => financeService.simulation(householdId, appliedDate, appliedBalance),
    enabled: Boolean(householdId),
  });
  const createRecovery = useMutation({
    mutationFn: financeService.createRecovery,
    onSuccess: (plan) => {
      invalidateBudgetQueries(queryClient, householdId);
      toast.success(
        `Ajuste temporal activado: ${formatCents(plan.monthlyAdjustmentCents, currentHousehold?.currency)} al mes.`,
      );
    },
  });

  useHouseholdDraftGuard({
    dirty: date !== initialDate || balance !== '' || appliedDate !== initialDate || appliedBalance !== undefined || mode !== 'RECOMMENDED' || modeValue !== '',
    pending: createRecovery.isPending,
  });
  if (simulation.isPending) return <LoadingState label="Simulando fecha" />;
  if (simulation.isError) return <ErrorState description={simulation.error.message} onRetry={simulation.refetch} />;

  const data = simulation.data;
  if (!data.readiness.ready) {
    return <EmptyState action={<Link className="font-bold text-brand-strong" to="/hogar">Completar reparto</Link>} description="Completa las personas activas antes de simular." icon={Gauge} title="Presupuesto no disponible" />;
  }
  const currency = currentHousehold.currency;
  const status = financialStatus[data.financialStatus] ?? {
    description: 'El servidor no ha podido clasificar esta previsión.',
    label: 'Estado no disponible',
  };
  const upcomingPayments = data.upcomingPayments ?? [];
  // Overdue payments are already in "Atrasado"; this list is what is being
  // saved for payments still to come.
  const reserveLines = (data.reserveLines ?? []).filter((line) => !line.overdue);
  const immediateContributionCents = data.deficitCents;
  const totalWithImmediateContributionCents =
    data.monthlyStandardBudgetCents + immediateContributionCents;
  const balanceAfterImmediateContributionCents =
    data.relevantAvailableBalanceCents + immediateContributionCents;
  // A real recovery plan can only come from today's date and the real balance.
  const isHypothetical = appliedDate !== initialDate || appliedBalance !== undefined;
  function resetToRealData() {
    setDate(initialDate);
    setAppliedDate(initialDate);
    setBalance('');
    setAppliedBalance(undefined);
  }
  const recoveryBody = () => ({
    deficitCents: data.deficitCents,
    mode,
    startsOn: appliedDate,
    ...(mode === 'MAX_MONTHLY' ? { maximumMonthlyCents: eurosInputToCents(modeValue) } : {}),
  });

  function activateMonthlyAdjustment() {
    try {
      createRecovery.mutate({ householdId, body: recoveryBody() });
    } catch (error) {
      toast.error(error.message);
    }
  }

  function adjustThisMonth() {
    createRecovery.mutate({
      householdId,
      body: {
        deficitCents: data.deficitCents,
        mode: 'TARGET_MONTHS',
        startsOn: appliedDate,
        targetMonths: 1,
      },
    });
  }

  return (
    <div className="space-y-8">
      <PageHeader title="Mes" />
      <MonthTabs />
      <h2 className="text-xl font-extrabold">¿Y si…? Otra fecha u otro saldo</h2>
      <form
        className="grid gap-4 rounded-2xl border border-border bg-surface p-5 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          try {
            setAppliedBalance(balance ? eurosInputToCents(balance) : undefined);
            setAppliedDate(date);
          } catch (error) {
            toast.error(error.message);
          }
        }}
      >
        <div className="min-w-0">
          <label className="text-sm font-bold" htmlFor="simulation-date">Fecha a simular</label>
          <input className="mt-2 min-h-12 w-full rounded-xl border border-border-strong px-3" id="simulation-date" onChange={(event) => setDate(event.target.value)} required type="date" value={date} />
        </div>
        <div>
          <label className="text-sm font-bold" htmlFor="simulation-balance">Saldo alternativo (opcional)</label>
          <input className="mt-2 min-h-12 w-full rounded-xl border border-border-strong px-3" id="simulation-balance" inputMode="decimal" onChange={(event) => setBalance(event.target.value)} value={balance} />
        </div>
        <button className="min-h-12 rounded-xl bg-brand px-5 font-bold text-on-brand sm:col-span-2 sm:justify-self-start" type="submit">Actualizar simulación</button>
      </form>

      <section className="grid gap-3 sm:grid-cols-2" aria-label="Resultado de la simulación">
        <article className="rounded-2xl border border-border bg-surface p-5"><p className="text-sm text-text-muted">Aportación conjunta del mes</p><p className="mt-2 text-2xl font-extrabold">{formatCents(data.monthlyStandardBudgetCents, currency)}</p></article>
        <article className={`rounded-2xl p-5 ${data.deficitCents ? 'bg-red-950 text-white' : 'bg-brand-deep text-on-brand'}`}><p className="text-sm opacity-80">Falta dinero</p><p className="mt-2 text-2xl font-extrabold">{formatCents(data.deficitCents, currency)}</p></article>
      </section>

      <section
        aria-labelledby="simulation-forecast"
        className="rounded-2xl border border-border bg-surface p-5 shadow-card sm:p-6"
      >
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-strong">
            <ShieldAlert aria-hidden="true" className="size-5" />
          </span>
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-text-soft">Riesgo y previsión</p>
            <h2 className="mt-1 text-lg font-extrabold" id="simulation-forecast">{status.label}</h2>
            <p className="mt-2 text-sm leading-6 text-text-muted">{status.description}</p>
          </div>
        </div>
        {data.funding ? <FundingExplanation currency={currency} funding={data.funding} basis={data.fundingBasis} /> : null}
      </section>

      <section aria-labelledby="simulation-payments">
        <div className="flex items-center gap-3">
          <CalendarClock aria-hidden="true" className="size-6 text-brand-strong" />
          <div>
            <h2 className="text-lg font-bold" id="simulation-payments">Próximos pagos</h2>
            <p className="text-sm text-text-muted">Vencimientos calculados para la fecha simulada.</p>
          </div>
        </div>
        {upcomingPayments.length ? (
          <ul className="mt-4 grid gap-3 sm:grid-cols-2">
            {upcomingPayments.map((payment) => (
              <li className="rounded-2xl border border-border bg-surface p-4" key={payment.expenseId}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-bold">{payment.name}</p>
                    <p className="mt-1 text-xs text-text-muted">
                      Vence el {formatCivilDate(payment.dueDate)} · {remainingDaysLabel(payment.daysRemaining)}
                    </p>
                  </div>
                  <p className="shrink-0 font-extrabold">{formatCents(payment.amountCents, currency)}</p>
                </div>
                <p className="mt-3 text-xs font-semibold text-text-soft">
                  {payment.scope === 'PERSONAL' ? 'Gasto personal' : 'Gasto común'}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-4 rounded-2xl bg-surface-muted p-4 text-sm text-text-muted">No hay pagos futuros desde esta fecha.</p>
        )}
      </section>

      <section aria-labelledby="simulation-reserve-lines">
        <div className="flex items-center gap-3">
          <WalletCards aria-hidden="true" className="size-6 text-brand-strong" />
          <div>
            <h2 className="text-lg font-bold" id="simulation-reserve-lines">Ahorro para pagos grandes</h2>
            <p className="text-sm text-text-muted">Lo que ya debería estar ahorrado para cada pago común que no es mensual.</p>
          </div>
        </div>
        {reserveLines.length ? (
          <ul className="mt-4 space-y-3">
            {reserveLines.map((line) => (
              <li className="rounded-2xl border border-border bg-surface p-4" key={line.expenseId}>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <p className="font-bold">{line.name}</p>
                    <p className="mt-1 text-xs text-text-muted">
                      Vence el {formatCivilDate(line.dueDate)} · {remainingDaysLabel(line.daysRemaining, line.overdue)}
                    </p>
                  </div>
                  <dl className="grid grid-cols-2 gap-x-5 gap-y-1 text-sm sm:text-right">
                    <div>
                      <dt className="text-xs text-text-muted">Ahorrado a esa fecha</dt>
                      <dd className="font-extrabold">{formatCents(line.reserveCents, currency)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-text-muted">Importe del pago</dt>
                      <dd className="font-extrabold">{formatCents(line.targetAmountCents, currency)}</dd>
                    </div>
                  </dl>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-4 rounded-2xl bg-surface-muted p-4 text-sm text-text-muted">No hay pagos grandes pendientes de ahorrar en esta fecha.</p>
        )}
      </section>

      {data.deficitCents > 0 ? (
        <section className="rounded-3xl border border-red-200 bg-red-50 p-5 sm:p-7" aria-labelledby="recovery-title">
          <TriangleAlert className="size-6 text-red-700" aria-hidden="true" />
          <h2 className="mt-3 text-lg font-bold text-red-950" id="recovery-title">Recuperar sin aportarlo todo de golpe</h2>
          <article className="mt-5 rounded-2xl border border-red-200 bg-white p-5 text-red-950" aria-labelledby="immediate-contribution-title">
            <h3 className="text-base font-extrabold" id="immediate-contribution-title">Si lo aportáis hoy</h3>
            <p className="mt-1 text-sm leading-6 text-red-900">
              Una aportación extraordinaria cubriría el déficit de esta simulación de una vez.
            </p>
            <dl className="mt-4 grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl bg-red-50 p-3">
                <dt className="text-xs font-semibold text-red-900">Aporte extraordinario hoy</dt>
                <dd className="mt-1 text-lg font-extrabold">{formatCents(immediateContributionCents, currency)}</dd>
              </div>
              <div className="rounded-xl bg-red-50 p-3">
                <dt className="text-xs font-semibold text-red-900">Total a aportar este mes</dt>
                <dd className="mt-1 text-lg font-extrabold">{formatCents(totalWithImmediateContributionCents, currency)}</dd>
              </div>
              <div className="rounded-xl bg-red-50 p-3">
                <dt className="text-xs font-semibold text-red-900">Saldo después del aporte</dt>
                <dd className="mt-1 text-lg font-extrabold">{formatCents(balanceAfterImmediateContributionCents, currency)}</dd>
              </div>
            </dl>
            <p className="mt-3 text-xs leading-5 text-red-900">
              Este cálculo es informativo: no crea ni registra una aportación.
            </p>
          </article>
          {isHypothetical ? (
            <div className="mt-6 rounded-2xl border border-red-200 bg-white p-5 text-red-950">
              <h3 className="text-base font-extrabold">Aplicar un ajuste temporal</h3>
              <p className="mt-1 text-sm leading-6 text-red-900">
                Esta simulación usa {appliedBalance !== undefined && appliedDate !== initialDate ? 'otra fecha y otro saldo' : appliedBalance !== undefined ? 'un saldo alternativo' : 'otra fecha'}. Un ajuste real solo puede calcularse con la fecha de hoy y vuestro saldo real, para no cobrar de más ni de menos.
              </p>
              <button
                className="mt-4 min-h-12 rounded-xl border border-red-300 bg-white px-5 font-bold text-red-950 hover:bg-red-100"
                onClick={resetToRealData}
                type="button"
              >
                Simular con mis datos reales
              </button>
            </div>
          ) : <>
          <div className="mt-6">
            <h3 className="text-base font-extrabold text-red-950">Aplicar un ajuste temporal</h3>
            <p className="mt-1 text-sm leading-6 text-red-900">
              Elige la cuota mensual y aplícala directamente. Se incluirá al preparar el mes, sin cambiar el presupuesto estándar.
            </p>
          </div>
          <fieldset className="mt-5">
            <legend className="text-sm font-bold text-red-950">Importe mensual</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <label className="flex min-h-12 items-center gap-3 rounded-xl border border-red-300 bg-white px-3.5 py-2.5 text-sm font-semibold has-[:checked]:border-red-800 has-[:checked]:bg-red-100">
                <input
                  checked={mode === 'RECOMMENDED'}
                  className="size-4 accent-red-800"
                  name="recovery-mode"
                  onChange={() => {
                    setMode('RECOMMENDED');
                    setModeValue('');
                  }}
                  type="radio"
                />
                Usar la recomendación
              </label>
              <label className="flex min-h-12 items-center gap-3 rounded-xl border border-red-300 bg-white px-3.5 py-2.5 text-sm font-semibold has-[:checked]:border-red-800 has-[:checked]:bg-red-100">
                <input
                  checked={mode === 'MAX_MONTHLY'}
                  className="size-4 accent-red-800"
                  name="recovery-mode"
                  onChange={() => setMode('MAX_MONTHLY')}
                  type="radio"
                />
                Elegir mi importe mensual
              </label>
            </div>
          </fieldset>
          {mode === 'MAX_MONTHLY' ? (
            <div className="mt-4 max-w-sm">
              <label className="text-sm font-bold text-red-950" htmlFor="recovery-value">Ajuste mensual (€)</label>
              <input
                className="mt-2 min-h-12 w-full rounded-xl border border-red-300 bg-white px-3"
                id="recovery-value"
                inputMode="decimal"
                min="0,01"
                onChange={(event) => setModeValue(event.target.value)}
                placeholder="0,00"
                value={modeValue}
              />
            </div>
          ) : null}
          <div className="mt-5 flex flex-col gap-2 min-[430px]:flex-row">
            <button
              className="min-h-12 rounded-xl bg-red-900 px-5 font-bold text-white disabled:cursor-not-allowed disabled:opacity-60"
              disabled={createRecovery.isPending}
              onClick={activateMonthlyAdjustment}
              type="button"
            >
              {createRecovery.isPending ? 'Aplicando ajuste…' : 'Aplicar ajuste mensual'}
            </button>
            <button
              className="min-h-12 rounded-xl border border-red-300 bg-white px-5 font-bold text-red-950 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-60"
              disabled={createRecovery.isPending}
              onClick={adjustThisMonth}
              type="button"
            >
              Ajustar todo este mes
            </button>
          </div>
          {createRecovery.isError ? <p className="mt-3 text-sm text-red-800" role="alert">{createRecovery.error.message}</p> : null}
          </>}
        </section>
      ) : null}
    </div>
  );
}
