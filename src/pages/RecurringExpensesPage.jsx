import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarCheck2,
  CheckCircle2,
  ChevronDown,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
  UserRound,
  UsersRound,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import toast from 'react-hot-toast';
import { useParams, useSearchParams } from 'react-router-dom';
import { z } from 'zod';

import { queryKeys } from '../api/queryKeys';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorState, LoadingState } from '../components/ui/FeedbackStates';
import { PageHeader } from '../components/ui/PageHeader';
import { StatusBadge } from '../components/ui/StatusBadge';
import { AuthError, SubmitButton } from '../features/auth/components/AuthFeedback';
import { FormField } from '../features/auth/components/FormField';
import { RecurringExpenseDetails } from '../features/finance/RecurringExpenseDetails';
import { PaymentOccurrenceForm } from '../features/finance/PaymentOccurrenceForm';
import { financeService } from '../features/finance/financeService';
import { invalidateBudgetQueries } from '../features/finance/invalidateBudgetQueries';
import {
  expenseFrequencies,
  formatFrequency,
  frequencyOptions,
  isValidIntervalWeeks,
  maxIntervalWeeks,
  minIntervalWeeks,
} from '../features/finance/recurringFrequency';
import { eurosInputToCents, formatCents, isoDate } from '../features/finance/money';
import { householdService } from '../features/households/householdService';
import { useHousehold } from '../features/households/useHousehold';
import { PurchaseLinkedExpenses } from '../features/purchases/PurchaseLinkedExpenses';
import { linkedPurchaseExpenses, useLinkedPurchaseExpenses } from '../features/purchases/linkedPurchaseExpenses';
import { CategoryIconBadge } from '../features/households/categoryIcons';
import {
  FormCard,
  ConfirmationDialog,
  ExpenseFilters,
  HouseholdGate,
  SelectField,
  TextareaField,
} from './expensePageShared';
import {
  categoriesFrom,
  formatCivilDate,
  peopleFrom,
  positiveMoneyInputSchema,
  todayIso,
} from './expensePageUtils';
import { startsWithNewForm } from '../features/finance/startsWithNewForm';
import { MoreInfo } from '../components/ui/MoreInfo';

// Without an explicit start date the expense starts at its next payment, or
// today if that payment is already overdue: never after the next payment.
function effectiveStartDate(values) {
  if (values.startDate) return values.startDate;
  const today = todayIso();
  return values.nextDueDate && values.nextDueDate < today ? values.nextDueDate : today;
}

const recurringSchema = z
  .object({
    name: z.string().trim().min(1, 'Introduce un nombre.').max(120),
    categoryId: z.string().min(1, 'Selecciona una categoría.'),
    amount: positiveMoneyInputSchema,
    scope: z.enum(['HOUSEHOLD', 'PERSONAL']),
    personalPersonId: z.string().optional(),
    frequency: z.enum(expenseFrequencies),
    intervalMonths: z.string().optional(),
    intervalWeeks: z.string().optional(),
    // Optional: when empty it is derived from the next payment (see effectiveStartDate).
    startDate: z.string().optional(),
    nextDueDate: z.string().min(1, 'Indica cuándo toca el próximo pago.'),
    endDate: z.string().optional(),
    marginMode: z.enum(['GENERAL', 'SPECIFIC']),
    safetyMargin: z.string().optional(),
    remindersEnabled: z.boolean(),
    withoutMargin: z.boolean(),
    notes: z.string().trim().max(2_000, 'Las notas son demasiado largas.').optional(),
  })
  .superRefine((values, context) => {
    if (values.scope === 'PERSONAL' && !values.personalPersonId) {
      context.addIssue({
        code: 'custom',
        message: 'Selecciona la persona responsable.',
        path: ['personalPersonId'],
      });
    }
    if (
      values.frequency === 'CUSTOM_MONTHS' &&
      (!values.intervalMonths || Number(values.intervalMonths) < 1)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Indica cada cuántos meses se repite.',
        path: ['intervalMonths'],
      });
    }
    if (values.frequency === 'CUSTOM_WEEKS' && !isValidIntervalWeeks(Number(values.intervalWeeks))) {
      context.addIssue({
        code: 'custom',
        message: 'Introduce un número entero de semanas entre 2 y 520. Para una semana, elige Semanal.',
        path: ['intervalWeeks'],
      });
    }
    if (values.endDate && values.nextDueDate && values.endDate < values.nextDueDate) {
      context.addIssue({
        code: 'custom',
        message: 'No puede terminar antes del próximo pago.',
        path: ['endDate'],
      });
    }
    if (values.startDate && values.nextDueDate && values.nextDueDate < values.startDate) {
      context.addIssue({
        code: 'custom',
        message: 'El próximo pago no puede ser anterior a la fecha de inicio.',
        path: ['startDate'],
      });
    }
    if (values.marginMode === 'SPECIFIC' && !values.withoutMargin) {
      const normalized = String(values.safetyMargin ?? '').trim().replace(',', '.');
      const percent = Number(normalized);
      if (
        !/^\d{1,3}(?:\.\d{1,2})?$/.test(normalized) ||
        !Number.isFinite(percent) ||
        percent < 0 ||
        percent > 100
      ) {
        context.addIssue({
          code: 'custom',
          message: 'El margen debe estar entre 0 % y 100 %, con hasta dos decimales.',
          path: ['safetyMargin'],
        });
      }
    }
  });

function centsForInput(cents) {
  return Number.isSafeInteger(cents) ? (cents / 100).toFixed(2) : '';
}

function bpsForInput(bps) {
  return Number.isInteger(bps) ? String(bps / 100).replace('.', ',') : '';
}

function marginInputToBps(value) {
  return Math.round(Number(String(value).trim().replace(',', '.')) * 100);
}

function RecurringForm({ categories, householdId, initialExpense = null, onClose, people }) {
  const queryClient = useQueryClient();
  const isEditing = Boolean(initialExpense);
  const weeksSuggested = useRef(initialExpense?.intervalWeeks != null);
  const saveExpense = useMutation({
    mutationFn: isEditing ? financeService.updateRecurring : financeService.createRecurring,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.recurringExpenses.all(householdId) }),
        queryClient.invalidateQueries({ queryKey: ['calendar', householdId] }),
        invalidateBudgetQueries(queryClient, householdId),
      ]);
      toast.success(isEditing ? 'Gasto recurrente actualizado.' : 'Gasto recurrente creado.');
      onClose();
    },
  });
  const {
    formState: { errors },
    getValues,
    handleSubmit,
    register,
    setValue,
    watch,
  } = useForm({
    defaultValues: {
      amount: centsForInput(initialExpense?.amountCents),
      categoryId: initialExpense?.categoryId ?? categories[0]?.id ?? '',
      endDate: isoDate(initialExpense?.endDate),
      frequency: initialExpense?.frequency ?? 'MONTHLY',
      intervalMonths: initialExpense?.intervalMonths
        ? String(initialExpense.intervalMonths)
        : '',
      intervalWeeks: initialExpense?.intervalWeeks != null
        ? String(initialExpense.intervalWeeks)
        : '',
      marginMode: Number.isInteger(initialExpense?.safetyMarginOverrideBps)
        ? 'SPECIFIC'
        : 'GENERAL',
      name: initialExpense?.name ?? '',
      nextDueDate: isoDate(initialExpense?.nextDueDate) || todayIso(),
      notes: initialExpense?.notes ?? '',
      personalPersonId: initialExpense?.personalPersonId ?? '',
      remindersEnabled: initialExpense?.remindersEnabled ?? true,
      safetyMargin: bpsForInput(initialExpense?.safetyMarginOverrideBps),
      scope: initialExpense?.scope ?? 'HOUSEHOLD',
      startDate: isoDate(initialExpense?.startDate),
      withoutMargin: initialExpense?.safetyMarginOverrideBps === 0,
    },
    resolver: zodResolver(recurringSchema),
  });
  const scope = watch('scope');
  const frequency = watch('frequency');
  const intervalWeeks = Number(watch('intervalWeeks'));
  const frequencyRegistration = register('frequency', {
    onChange: (event) => {
      if (event.target.value === 'CUSTOM_WEEKS' && !weeksSuggested.current) {
        weeksSuggested.current = true;
        if (!getValues('intervalWeeks')) {
          setValue('intervalWeeks', '4', { shouldDirty: true });
        }
      }
    },
  });
  const marginMode = watch('marginMode');
  const withoutMargin = watch('withoutMargin');
  // Rarely needed fields live under "Más opciones"; they open by themselves
  // when the expense already uses them or one of them has an error.
  const [moreOptions, setMoreOptions] = useState(() => Boolean(
    initialExpense?.endDate ||
    initialExpense?.notes ||
    Number.isInteger(initialExpense?.safetyMarginOverrideBps),
  ));
  const showMoreOptions = moreOptions || Boolean(
    errors.startDate || errors.endDate || errors.safetyMargin || errors.notes,
  );

  const onSubmit = handleSubmit(async (values) => {
    try {
      await saveExpense.mutateAsync({
        householdId,
        ...(isEditing ? { expenseId: initialExpense.id } : {}),
        body: {
          amountCents: eurosInputToCents(values.amount),
          categoryId: values.categoryId,
          endDate: values.endDate || null,
          frequency: values.frequency,
          intervalMonths:
            values.frequency === 'CUSTOM_MONTHS' ? Number(values.intervalMonths) : null,
          intervalWeeks:
            values.frequency === 'CUSTOM_WEEKS' ? Number(values.intervalWeeks) : null,
          name: values.name,
          nextDueDate: values.nextDueDate,
          notes: values.notes || null,
          personalPersonId: values.scope === 'PERSONAL' ? values.personalPersonId : null,
          remindersEnabled: values.remindersEnabled,
          safetyMarginOverrideBps:
            values.withoutMargin
              ? 0
              : values.marginMode === 'SPECIFIC'
              ? marginInputToBps(values.safetyMargin)
              : null,
          scope: values.scope,
          startDate: effectiveStartDate(values),
        },
      });
    } catch {
      // El error normalizado se muestra dentro del formulario.
    }
  });

  return (
    <FormCard
      description={
        isEditing
          ? 'Actualiza el próximo vencimiento sin alterar los pagos ya registrados.'
          : 'Define el importe esperado y cuándo vuelve a vencer.'
      }
      onClose={onClose}
      title={isEditing ? `Editar ${initialExpense.name}` : 'Añadir gasto recurrente'}
    >
      {categories.length === 0 ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
          Necesitas al menos una categoría activa antes de añadir un gasto.
        </p>
      ) : (
        <form
          aria-label={isEditing ? `Editar ${initialExpense.name}` : 'Crear gasto recurrente'}
          className="space-y-5"
          noValidate
          onSubmit={onSubmit}
        >
          <div className="grid gap-5 sm:grid-cols-2">
            <FormField
              error={errors.name?.message}
              label="Nombre del gasto"
              placeholder="Por ejemplo, alquiler"
              {...register('name')}
            />
            <SelectField error={errors.categoryId?.message} label="Categoría" {...register('categoryId')}>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </SelectField>
            <FormField
              error={errors.amount?.message}
              inputMode="decimal"
              label="Importe previsto (€)"
              placeholder="0,00"
              {...register('amount')}
            />
            <SelectField error={errors.frequency?.message} label="Periodicidad" {...frequencyRegistration}>
              {Object.entries(frequencyOptions).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </SelectField>
          </div>

          {frequency === 'CUSTOM_WEEKS' ? (
            <FormField
              error={errors.intervalWeeks?.message}
              help={isValidIntervalWeeks(intervalWeeks)
                ? `Cada ${intervalWeeks} semanas significa cada ${intervalWeeks * 7} días. No es lo mismo que un cobro mensual: la fecha puede cambiar de un mes a otro.`
                : 'Introduce entre 2 y 520 semanas. Para un cobro cada semana, elige Semanal.'}
              inputMode="numeric"
              label="Se repite cada (semanas)"
              max={maxIntervalWeeks}
              min={minIntervalWeeks}
              step="1"
              type="number"
              {...register('intervalWeeks')}
            />
          ) : null}

          {frequency === 'CUSTOM_MONTHS' ? (
            <FormField
              error={errors.intervalMonths?.message}
              inputMode="numeric"
              label="Se repite cada (meses)"
              max="120"
              min="1"
              type="number"
              {...register('intervalMonths')}
            />
          ) : null}

          <fieldset>
            <legend className="text-sm font-bold text-text">Tipo de gasto</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {[
                ['HOUSEHOLD', UsersRound, 'Común', 'Se incluye en el presupuesto del hogar.'],
                ['PERSONAL', UserRound, 'Personal', 'Se asigna a una persona concreta.'],
              ].map(([value, Icon, label, description]) => (
                <label
                  className="flex min-h-16 items-start gap-3 rounded-xl border border-border-strong p-3.5 has-[:checked]:border-brand has-[:checked]:bg-brand-soft"
                  key={value}
                >
                  <input className="mt-1 size-4 accent-brand" type="radio" value={value} {...register('scope')} />
                  <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-brand-strong" />
                  <span>
                    <span className="block text-sm font-bold">{label}</span>
                    <span className="mt-0.5 block text-xs leading-5 text-text-muted">{description}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          {scope === 'PERSONAL' ? (
            <SelectField
              error={errors.personalPersonId?.message}
              label="Persona responsable"
              {...register('personalPersonId')}
            >
              <option value="">Selecciona una persona</option>
              {people.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
            </SelectField>
          ) : null}

          <FormField
            error={errors.nextDueDate?.message}
            help="Cuándo toca pagarlo la próxima vez. Puede ser una fecha ya pasada si aún no lo has pagado."
            label="Próximo pago"
            type="date"
            {...register('nextDueDate')}
          />

          <label className="flex min-h-11 items-center gap-3 rounded-xl bg-surface-muted px-3.5 py-3 text-sm font-semibold text-text">
            <input className="size-4 accent-brand" type="checkbox" {...register('remindersEnabled')} />
            Avisarme antes de cada pago
          </label>

          <button
            aria-controls="recurring-more-options"
            aria-expanded={showMoreOptions}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl px-1 text-sm font-bold text-brand-strong hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            onClick={() => setMoreOptions((open) => !open)}
            type="button"
          >
            {showMoreOptions ? 'Ocultar opciones' : 'Más opciones'}
            <span className="font-normal text-text-muted">(fecha de fin, margen, notas)</span>
          </button>

          <div className="space-y-5" hidden={!showMoreOptions} id="recurring-more-options">
          <div className="date-fields-grid grid min-w-0 gap-5">
            <FormField
              error={errors.endDate?.message}
              help="Fecha del pago final, solo si tiene final (préstamo, financiación). Si no, déjala vacía."
              label="Termina el (opcional)"
              type="date"
              {...register('endDate')}
            />
            <FormField
              error={errors.startDate?.message}
              help="Cuándo empezó este gasto. Si la dejas vacía, usamos el próximo pago."
              label="Fecha de inicio (opcional)"
              type="date"
              {...register('startDate')}
            />
          </div>

          <fieldset>
            <legend className="text-sm font-bold text-text">Margen de seguridad</legend>
            <MoreInfo className="mt-1">
              Un gasto recurrente tiene importe conocido: no lleva el margen general. Solo lleva margen si se lo pones aquí o a su categoría.
            </MoreInfo>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {[
                ['GENERAL', 'Según la categoría', 'Usa el margen de su categoría, si tiene. Si no, ninguno.'],
                ['SPECIFIC', 'Margen propio', 'Solo se aplica a este gasto.'],
              ].map(([value, label, description]) => (
                <label
                  className="flex min-h-16 items-start gap-3 rounded-xl border border-border-strong p-3.5 has-[:checked]:border-brand has-[:checked]:bg-brand-soft"
                  key={value}
                >
                  <input
                    className="mt-1 size-4 accent-brand"
                    type="radio"
                    value={value}
                    {...register('marginMode')}
                  />
                  <span>
                    <span className="block text-sm font-bold">{label}</span>
                    <span className="mt-0.5 block text-xs leading-5 text-text-muted">
                      {description}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          {marginMode === 'SPECIFIC' && !withoutMargin ? (
            <FormField
              error={errors.safetyMargin?.message}
              help="Admite valores entre 0 y 100, con hasta dos decimales."
              inputMode="decimal"
              label="Margen específico (%)"
              placeholder="10"
              {...register('safetyMargin')}
            />
          ) : null}

          <label className="flex min-h-11 items-start gap-3 rounded-xl bg-surface-muted px-3.5 py-3 text-sm text-text">
            <input className="mt-0.5 size-4 accent-brand" type="checkbox" {...register('withoutMargin')} />
            <span>
              <span className="block font-bold">Sin margen para este gasto</span>
              <span className="mt-0.5 block text-xs leading-5 text-text-muted">Ignora el margen de la categoría.</span>
            </span>
          </label>

          <TextareaField
            error={errors.notes?.message}
            label="Notas (opcional)"
            maxLength={2_000}
            placeholder="Información útil para reconocer este gasto"
            {...register('notes')}
          />
          </div>
          <AuthError error={saveExpense.error} />
          <SubmitButton isPending={saveExpense.isPending} pendingLabel="Guardando gasto…">
            {isEditing ? 'Guardar cambios' : 'Guardar gasto recurrente'}
          </SubmitButton>
        </form>
      )}
    </FormCard>
  );
}

export function RecurringExpensesPage() {
  const queryClient = useQueryClient();
  const { expenseId: routeExpenseId } = useParams();
  const [searchParams] = useSearchParams();
  const household = useHousehold();
  const householdId = household.currentHousehold?.id;
  const currency = household.currentHousehold?.currency ?? 'EUR';
  const purchases = useLinkedPurchaseExpenses(householdId);
  const [showForm, setShowForm] = useState(startsWithNewForm);
  const [paymentSelection, setPaymentSelection] = useState(null);
  const paymentSelectionRef = useRef(null);
  const paymentExpenseId = paymentSelection?.expenseId ?? null;
  const selectPayment = useCallback((expenseId) => {
    const nextSelection = expenseId ? { expenseId } : null;
    paymentSelectionRef.current = nextSelection;
    setPaymentSelection(nextSelection);
  }, []);
  const [editingExpenseId, setEditingExpenseId] = useState(null);
  const [deletingExpenseId, setDeletingExpenseId] = useState(null);
  const [expandedExpenseId, setExpandedExpenseId] = useState(routeExpenseId ?? null);
  // Edit/details/delete are occasional: they live behind "Más" so the card keeps one clear action.
  const [actionsExpenseId, setActionsExpenseId] = useState(null);
  const [search, setSearch] = useState('');
  const [scopeFilter, setScopeFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const expenses = useQuery({
    enabled: Boolean(householdId),
    queryFn: () => financeService.recurring(householdId),
    queryKey: queryKeys.recurringExpenses.all(householdId),
  });
  const categoriesQuery = useQuery({
    enabled: Boolean(householdId),
    queryFn: () => householdService.listCategories(householdId),
    queryKey: queryKeys.categories.list(householdId),
  });
  const peopleQuery = useQuery({
    enabled: Boolean(householdId),
    queryFn: () => householdService.listPeople(householdId),
    queryKey: ['householdPeople', householdId],
  });
  const categories = categoriesFrom(categoriesQuery.data);
  const people = peopleFrom(peopleQuery.data).filter((person) => person.isActive !== false);
  const deleteExpense = useMutation({
    mutationFn: financeService.deleteRecurring,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.recurringExpenses.all(householdId) }),
        invalidateBudgetQueries(queryClient, householdId),
        queryClient.invalidateQueries({ queryKey: ['calendar', householdId] }),
      ]);
      setDeletingExpenseId(null);
      toast.success('Gasto recurrente eliminado del presupuesto.');
    },
  });
  const routeExpenseFound = Boolean(
    routeExpenseId &&
      expenses.isSuccess &&
      expenses.data.some((expense) => expense.id === routeExpenseId),
  );
  const routeExpenseMissing = Boolean(routeExpenseId && expenses.isSuccess && !routeExpenseFound);
  const shouldRegisterRoutePayment = searchParams.get('action') === 'register-payment';
  const expenseToDelete = expenses.data?.find((expense) => expense.id === deletingExpenseId);
  const filteredExpenses = useMemo(() => {
    const normalized = search.trim().toLocaleLowerCase('es');
    return (expenses.data ?? []).filter((expense) => {
      const matchesSearch = !normalized || [
        expense.name,
        expense.category?.name,
        expense.notes,
        expense.personalPerson?.name,
      ].some((value) => String(value ?? '').toLocaleLowerCase('es').includes(normalized));
      return matchesSearch &&
        (scopeFilter === 'ALL' || expense.scope === scopeFilter) &&
        (categoryFilter === 'ALL' || expense.categoryId === categoryFilter);
    });
  }, [categoryFilter, expenses.data, scopeFilter, search]);

  useEffect(() => {
    if (routeExpenseId) setExpandedExpenseId(routeExpenseId);
  }, [routeExpenseId]);

  useEffect(() => {
    if (!routeExpenseFound) return;
    const linkedExpense = document.getElementById(`recurring-expense-${routeExpenseId}`);
    if (typeof linkedExpense?.scrollIntoView === 'function') {
      linkedExpense.scrollIntoView({ block: 'center' });
    }
  }, [routeExpenseFound, routeExpenseId]);

  useEffect(() => {
    if (routeExpenseFound && shouldRegisterRoutePayment) {
      setExpandedExpenseId(null);
      selectPayment(routeExpenseId);
    }
  }, [routeExpenseFound, routeExpenseId, selectPayment, shouldRegisterRoutePayment]);

  useEffect(() => () => { paymentSelectionRef.current = null; }, []);

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <PageHeader
          eyebrow="Gastos"
          title="Gastos recurrentes"
        />
        {household.currentHousehold ? (
          <button
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand px-5 py-3 text-sm font-extrabold text-on-brand shadow-sm hover:bg-brand-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            onClick={() => {
              setEditingExpenseId(null);
              selectPayment(null);
              setShowForm(true);
            }}
            type="button"
          >
            <Plus aria-hidden="true" className="size-5" />
            Añadir gasto recurrente
          </button>
        ) : null}
      </div>

      <HouseholdGate household={household}>
        <PurchaseLinkedExpenses query={purchases} householdId={householdId} currency={currency} kind="RECURRING" timezone={household.currentHousehold?.timezone} />
        {expenseToDelete ? (
          <ConfirmationDialog
            confirmLabel="Eliminar gasto"
            description="Dejará de aparecer en el presupuesto y en los próximos vencimientos. El historial de pagos se conservará."
            isPending={deleteExpense.isPending}
            onCancel={() => setDeletingExpenseId(null)}
            onConfirm={() =>
              deleteExpense.mutate({ householdId, expenseId: expenseToDelete.id })
            }
            pendingLabel="Eliminando…"
            title={`¿Eliminar ${expenseToDelete.name}?`}
          />
        ) : null}
        <AuthError error={deleteExpense.error} />
        {showForm ? (
          categoriesQuery.isPending || peopleQuery.isPending ? (
            <LoadingState label="Preparando formulario" />
          ) : categoriesQuery.isError || peopleQuery.isError ? (
            <ErrorState
              description={(categoriesQuery.error ?? peopleQuery.error)?.message}
              onRetry={() => {
                categoriesQuery.refetch();
                peopleQuery.refetch();
              }}
              title="No se puede preparar el formulario"
            />
          ) : (
            <RecurringForm
              categories={categories}
              householdId={householdId}
              onClose={() => setShowForm(false)}
              people={people}
            />
          )
        ) : null}

        {routeExpenseMissing ? (
          <div
            className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
            role="alert"
          >
            <p className="font-extrabold">No se encuentra el gasto enlazado</p>
            <p className="mt-1 leading-6">
              Puede que se haya archivado o que pertenezca a otro hogar. Puedes seguir consultando
              los demás gastos recurrentes.
            </p>
          </div>
        ) : null}

        {expenses.isPending ? <LoadingState label="Cargando gastos recurrentes" /> : null}
        {expenses.isError ? (
          <ErrorState
            description={expenses.error.message}
            onRetry={expenses.refetch}
            title="No se han podido cargar los gastos"
          />
        ) : null}
        {expenses.isSuccess && expenses.data.length === 0 && !linkedPurchaseExpenses(purchases.data, 'RECURRING').length ? (
          <EmptyState
            action={
              <button
                className="inline-flex min-h-11 items-center justify-center rounded-xl bg-brand px-4 py-2.5 text-sm font-bold text-on-brand hover:bg-brand-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                onClick={() => {
                  setEditingExpenseId(null);
                  setShowForm(true);
                }}
                type="button"
              >
                Añadir el primer gasto
              </button>
            }
            description="Añade pagos como alquiler, seguros o suscripciones para anticipar sus vencimientos."
            icon={CalendarCheck2}
            title="No hay gastos recurrentes"
          />
        ) : null}
        {expenses.isSuccess && expenses.data.length > 0 ? (
          <section aria-labelledby="listado-recurrentes">
            <h2 className="text-xl font-extrabold tracking-tight" id="listado-recurrentes">
              Todos los gastos recurrentes
            </h2>
            <div className="mt-4">
              <ExpenseFilters
                categories={categories}
                categoryId={categoryFilter}
                onCategoryChange={setCategoryFilter}
                onScopeChange={setScopeFilter}
                onSearchChange={setSearch}
                scope={scopeFilter}
                search={search}
              />
            </div>
            {filteredExpenses.length === 0 ? (
              <p className="mt-4 rounded-2xl border border-dashed border-border-strong p-6 text-center text-sm text-text-muted">
                No hay gastos que coincidan con los filtros.
              </p>
            ) : null}
            <ul className="mt-4 space-y-3">
              {filteredExpenses.map((expense) => {
                const isLinkedExpense = routeExpenseId === expense.id;
                const isExpanded = expandedExpenseId === expense.id;
                const isEditing = editingExpenseId === expense.id;
                // Keep the secondary actions visible while their panel is open.
                const actionsOpen = actionsExpenseId === expense.id || isEditing || isExpanded;

                return (
                <li
                  className={`rounded-2xl border bg-surface p-5 shadow-card ${
                    isLinkedExpense
                      ? 'border-brand ring-2 ring-brand-soft'
                      : 'border-border'
                  }`}
                  id={`recurring-expense-${expense.id}`}
                  key={expense.id}
                >
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="flex min-w-0 items-start gap-3">
                      <CategoryIconBadge category={expense.category} />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="break-words font-extrabold text-text">{expense.name}</h3>
                          <StatusBadge>{formatFrequency(expense)}</StatusBadge>
                        </div>
                        <p className="mt-1 text-sm text-text-muted">
                          {expense.category?.name ?? 'Sin categoría'} ·{' '}
                          {expense.scope === 'PERSONAL'
                            ? expense.personalPerson?.name ?? 'Personal'
                            : 'Gasto común'}
                        </p>
                        <p className="mt-2 flex flex-wrap items-center gap-2 text-sm font-semibold text-text">
                          Próximo pago: {formatCivilDate(expense.nextDueDate)}
                          {isoDate(expense.nextDueDate) < todayIso() ? (
                            <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-bold text-red-800">Atrasado</span>
                          ) : null}
                        </p>
                        {expense.endDate ? (
                          <p className="mt-1 text-sm text-text-muted">Termina el {formatCivilDate(expense.endDate)}</p>
                        ) : null}
                        {isLinkedExpense ? (
                          <p className="mt-2 text-xs font-bold uppercase tracking-wide text-brand-strong">
                            Gasto relacionado con el aviso
                          </p>
                        ) : null}
                      </div>
                    </div>
                    <div className="sm:text-right">
                      <p className="text-xl font-extrabold text-text">
                          {formatCents(expense.amountCents, currency)}
                        </p>
                      {Number.isInteger(expense.safetyMarginOverrideBps) ? (
                        <p className="mt-1 text-xs font-semibold text-text-muted">
                          Margen propio: {expense.safetyMarginOverrideBps / 100} %
                        </p>
                      ) : null}
                      <div className="mt-3 grid min-w-0 grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:justify-end">
                        <button
                          aria-controls={`recurring-payment-form-${expense.id}`}
                          aria-expanded={paymentExpenseId === expense.id}
                          className="inline-flex min-h-11 w-full min-w-0 items-center justify-center gap-2 rounded-xl border border-brand px-2 py-2 text-sm font-bold text-brand-strong hover:bg-brand-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus sm:w-auto sm:px-3"
                          id={`recurring-payment-trigger-${expense.id}`}
                          onClick={() => {
                            setEditingExpenseId(null);
                            setExpandedExpenseId(null);
                            selectPayment(paymentExpenseId === expense.id ? null : expense.id);
                          }}
                          type="button"
                        >
                          <CheckCircle2 aria-hidden="true" className="size-4" />
                          Marcar como pagado
                        </button>
                        <button
                          aria-controls={`recurring-actions-${expense.id}`}
                          aria-expanded={actionsOpen}
                          aria-label={`Acciones de ${expense.name}`}
                          className="inline-flex min-h-11 w-full min-w-0 items-center justify-center gap-2 rounded-xl border border-border-strong px-2 py-2 text-sm font-bold text-text hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus sm:w-auto sm:px-3"
                          onClick={() => {
                            if (!actionsOpen) {
                              setActionsExpenseId(expense.id);
                              return;
                            }
                            setActionsExpenseId(null);
                            setEditingExpenseId(null);
                            setExpandedExpenseId(null);
                          }}
                          type="button"
                        >
                          <MoreHorizontal aria-hidden="true" className="size-4" />
                          Más
                        </button>
                      </div>
                      {actionsOpen ? (
                        <div className="mt-2 grid min-w-0 grid-cols-3 gap-2 sm:flex sm:flex-wrap sm:justify-end" id={`recurring-actions-${expense.id}`}>
                        <button
                          className="inline-flex min-h-11 w-full min-w-0 items-center justify-center gap-2 rounded-xl border border-border-strong px-2 py-2 text-sm font-bold text-text hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus sm:w-auto sm:px-3"
                          onClick={() => {
                            setShowForm(false);
                            selectPayment(null);
                            setExpandedExpenseId(null);
                            setEditingExpenseId((current) =>
                              current === expense.id ? null : expense.id,
                            );
                          }}
                          type="button"
                        >
                          <Pencil aria-hidden="true" className="size-4" />
                          Editar
                        </button>
                        <button
                          aria-controls={`recurring-details-${expense.id}`}
                          aria-expanded={isExpanded}
                          className="inline-flex min-h-11 w-full min-w-0 items-center justify-center gap-2 rounded-xl border border-border-strong px-2 py-2 text-sm font-bold text-text hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus sm:w-auto sm:px-3"
                          onClick={() => {
                            setEditingExpenseId(null);
                            selectPayment(null);
                            setExpandedExpenseId((current) =>
                              current === expense.id ? null : expense.id,
                            );
                          }}
                          type="button"
                        >
                          <ChevronDown
                            aria-hidden="true"
                            className={`size-4 transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                          />
                          {isExpanded ? 'Ocultar' : 'Detalles'}
                        </button>
                        <button
                          aria-label={`Eliminar ${expense.name}`}
                          className="inline-flex min-h-11 w-full min-w-0 items-center justify-center gap-2 rounded-xl border border-red-300 px-2 py-2 text-sm font-bold text-red-800 hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 disabled:cursor-wait disabled:opacity-60 sm:w-auto sm:px-3"
                          disabled={deleteExpense.isPending}
                          onClick={() => {
                            deleteExpense.reset();
                            setEditingExpenseId(null);
                            selectPayment(null);
                            setDeletingExpenseId(expense.id);
                          }}
                          type="button"
                        >
                          <Trash2 aria-hidden="true" className="size-4" />
                          Eliminar
                        </button>
                        </div>
                      ) : null}
                    </div>
                  </div>
                  {paymentExpenseId === expense.id ? (
                    <PaymentOccurrenceForm
                      currency={currency}
                      expense={expense}
                      householdId={householdId}
                      id={`recurring-payment-form-${expense.id}`}
                      key={expense.id}
                      onClose={() => {
                        // Match the opening instance, not only the expense: a late
                        // response must not close or focus a newly opened form.
                        if (paymentSelectionRef.current !== paymentSelection) return;
                        selectPayment(null);
                        document.getElementById(`recurring-payment-trigger-${expense.id}`)?.focus();
                      }}
                    />
                  ) : null}
                  {isEditing ? (
                    categoriesQuery.isPending || peopleQuery.isPending ? (
                      <LoadingState label="Preparando edición" />
                    ) : categoriesQuery.isError || peopleQuery.isError ? (
                      <ErrorState
                        description={(categoriesQuery.error ?? peopleQuery.error)?.message}
                        onRetry={() => {
                          categoriesQuery.refetch();
                          peopleQuery.refetch();
                        }}
                        title="No se puede editar el gasto"
                      />
                    ) : (
                      <div className="mt-5">
                        <RecurringForm
                          categories={categories}
                          householdId={householdId}
                          initialExpense={expense}
                          key={expense.id}
                          onClose={() => setEditingExpenseId(null)}
                          people={people}
                        />
                      </div>
                    )
                  ) : null}
                  {isExpanded ? (
                    <div id={`recurring-details-${expense.id}`}>
                      <RecurringExpenseDetails
                        currency={currency}
                        expense={expense}
                        householdId={householdId}
                      />
                    </div>
                  ) : null}
                </li>
                );
              })}
            </ul>
          </section>
        ) : null}
      </HouseholdGate>
    </div>
  );
}
