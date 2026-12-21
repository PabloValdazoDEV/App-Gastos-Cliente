import { todayIso } from '../../pages/expensePageUtils';

export function daysBetween(fromIso, toIso) {
  const [fy, fm, fd] = fromIso.slice(0, 10).split('-').map(Number);
  const [ty, tm, td] = toIso.slice(0, 10).split('-').map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000);
}

export function dueLabel(dueDate, today = todayIso()) {
  const days = daysBetween(today, dueDate);
  if (days === 0) return 'Vence hoy';
  if (days === 1) return 'Vence mañana';
  if (days > 1) return `Vence en ${days} días`;
  if (days === -1) return 'Venció ayer';
  return `Venció hace ${-days} días`;
}

/*
 * What goes to the joint account this month, kept apart from personal
 * expenses (those never travel to the joint account). Uses the prepared month
 * when there is one, otherwise today's estimate.
 * - viewer: the person looking, when they are a member of the split.
 * - people: every person's joint transfer, for "lo que pone cada uno".
 */
export function jointContribution(data) {
  const prepared = data.planning?.contributions?.length ? data.planning.contributions : null;
  if (prepared) {
    const people = prepared.map((item) => {
      const extra = item.extraFunding ?? {};
      const jointCents = (item.standardHouseholdCents ?? 0) + (item.temporaryAdjustmentCents ?? 0) + (extra.agreedCents ?? 0);
      const pendingCents = (item.funding?.commonConfirmed ? 0 : (item.standardHouseholdCents ?? 0) + (item.temporaryAdjustmentCents ?? 0))
        + (extra.pendingCents ?? 0);
      return {
        id: item.householdPersonId,
        name: item.personName,
        isViewer: Boolean(item.canConfirmPersonal),
        jointCents,
        pendingCents,
        personalCents: item.personalAmountsHidden ? null : item.personalExpenseCents ?? 0,
      };
    });
    // The joint transfer is confirmed for the whole household at once.
    const jointConfirmed = prepared.every((item) => item.funding?.commonConfirmed);
    return { ...summarize(true, people), jointConfirmed };
  }
  if (!data.budget?.readiness?.ready || !data.budget?.contributions?.length) return null;
  const people = data.budget.contributions.map((item) => ({
    id: item.personId,
    name: item.personName,
    isViewer: Boolean(data.viewerPersonId) && item.personId === data.viewerPersonId,
    jointCents: item.standardHouseholdCents ?? 0,
    pendingCents: null,
    personalCents: item.personalExpenseCents ?? 0,
  }));
  return { ...summarize(false, people), jointConfirmed: false };
}

function summarize(prepared, people) {
  return {
    prepared,
    people,
    viewer: people.find((person) => person.isViewer) ?? null,
    totalJointCents: people.reduce((sum, person) => sum + person.jointCents, 0),
  };
}

/*
 * "No bajes de": the minimum the joint account must hold right now so every
 * payment is covered: what is still due this month, what is overdue, and the
 * savings that should already exist for later big payments (insurance…).
 * Same figure as "Necesita la cuenta conjunta" in Preparar el mes.
 */
export function jointFloorCents(fundingBasis) {
  if (!fundingBasis) return null;
  return (fundingBasis.pendingThisMonthCents ?? 0) + (fundingBasis.overdueCents ?? 0) + (fundingBasis.reserveForLaterCents ?? 0);
}
