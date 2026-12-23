import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, ReceiptText } from 'lucide-react';
import toast from 'react-hot-toast';

import { formatCivilDate } from '../../../pages/expensePageUtils';
import { financeService } from '../financeService';
import { invalidateBudgetQueries } from '../invalidateBudgetQueries';
import { invoiceScheduleKey, invoiceSuggestionsKey } from '../invoiceScheduleKey';
import { formatCents } from '../money';
import { formatFrequency } from '../recurringFrequency';

const primaryButton = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand px-4 py-2 text-sm font-bold text-on-brand hover:bg-brand-hover disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';

function SuggestionItem({ currency, householdId, item }) {
  const queryClient = useQueryClient();
  const add = useMutation({
    mutationFn: () => financeService.createInvoiceSchedule({
      householdId,
      body: {
        name: item.name,
        categoryId: item.categoryId,
        scope: item.scope,
        personalPersonId: item.scope === 'PERSONAL' ? item.personalPersonId : null,
        frequency: item.suggestion.frequency,
        intervalMonths: item.suggestion.intervalMonths,
        intervalWeeks: null,
        nextExpectedDate: item.suggestion.nextExpectedDate,
        endDate: null,
      },
    }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: invoiceSuggestionsKey(householdId) }),
        queryClient.invalidateQueries({ queryKey: invoiceScheduleKey(householdId) }),
        invalidateBudgetQueries(queryClient, householdId),
      ]);
      toast.success(`${item.name} ya está en el calendario. Puedes cambiarlo en Suministros.`);
    },
  });

  return (
    <li className="min-w-0 border-t border-border pt-3 first:border-t-0 first:pt-0">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="break-words font-bold">{item.name}</p>
          <p className="text-sm text-text-muted">
            {formatFrequency(item.suggestion)} · próxima hacia el {formatCivilDate(item.suggestion.nextExpectedDate)}
            {item.scope === 'PERSONAL' ? ` · Personal${item.personalPerson?.name ? ` · ${item.personalPerson.name}` : ''}` : ''}
          </p>
        </div>
        <p className="shrink-0 text-right">
          <span className="block text-xs text-text-muted">Por factura</span>
          <span className="font-extrabold tabular-nums">≈ {formatCents(item.estimate.amountCents, currency)}</span>
        </p>
      </div>
      <button className={`${primaryButton} mt-2`} disabled={add.isPending} onClick={() => add.mutate()} type="button">
        <CalendarPlus aria-hidden="true" className="size-4" />{add.isPending ? 'Añadiendo…' : 'Añadir al calendario'}
      </button>
      {add.isError ? <p className="mt-2 text-sm text-red-700" role="alert">{add.error.message}</p> : null}
    </li>
  );
}

/*
 * Bills with history but no repeating schedule: Home already counts them as an
 * estimate, but without a date they are missing here. One tap adds the
 * suggested schedule (rhythm and next date deduced from past bills).
 */
export function UndatedInvoices({ currency, householdId, scope = 'ALL' }) {
  const query = useQuery({
    queryKey: invoiceSuggestionsKey(householdId),
    queryFn: () => financeService.invoiceScheduleSuggestions(householdId),
    enabled: Boolean(householdId),
  });
  const items = (query.data ?? []).filter((item) => scope === 'ALL' || item.scope === scope);
  if (!items.length) return null;

  return (
    <section aria-labelledby="undated-invoices-heading" className="min-w-0 rounded-2xl border border-amber-300 bg-amber-50 p-4">
      <h2 className="flex items-center gap-2 text-lg font-bold" id="undated-invoices-heading">
        <ReceiptText aria-hidden="true" className="size-5 text-amber-800" />Suministros sin fecha
      </h2>
      <p className="mt-1 text-sm text-text-muted">Ya cuentan en Inicio, pero aquí no salen. Hemos deducido cuándo llegan por tus facturas anteriores.</p>
      <ul className="mt-3 space-y-3">
        {items.map((item) => <SuggestionItem currency={currency} householdId={householdId} item={item} key={item.key} />)}
      </ul>
    </section>
  );
}
