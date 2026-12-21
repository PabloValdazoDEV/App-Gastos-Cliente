import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ registerPayment: vi.fn(), fundPlanning: vi.fn() }));
vi.mock('../financeService', () => ({ financeService: { registerPayment: mocks.registerPayment, fundPlanning: mocks.fundPlanning } }));

import { dueLabel } from '../homeSummary';
import { ContributionCard, DuePaymentsCard } from './HomeSummary';

const household = { currency: 'EUR' };

function renderWithClient(ui) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>);
}

describe('Inicio: transferencia a la conjunta', () => {
  it('mes preparado: tu transferencia a la conjunta, lo que pone el resto y tus gastos personales aparte', () => {
    renderWithClient(<ContributionCard
      data={{ household, planning: { contributions: [
        { householdPersonId: 'p1', personName: 'Ana', canConfirmPersonal: false, personalAmountsHidden: true, standardHouseholdCents: 50_000, temporaryAdjustmentCents: 0, personalExpenseCents: 0, funding: { commonConfirmed: false } },
        { householdPersonId: 'p2', personName: 'Luis', canConfirmPersonal: true, standardHouseholdCents: 70_000, temporaryAdjustmentCents: 2_000, personalExpenseCents: 10_000, funding: { commonConfirmed: false }, extraFunding: { agreedCents: 0, pendingCents: 0 } },
      ] } }}
      month="2026-11"
      monthLabel="noviembre de 2026"
    />);
    expect(screen.getByRole('heading', { name: 'Tu transferencia a la conjunta en noviembre de 2026' })).toBeInTheDocument();
    expect(screen.getByText('720,00 €')).toBeInTheDocument();
    expect(screen.getByText('Te queda por transferir 720,00 €.')).toBeInTheDocument();
    expect(screen.getByText('Ana')).toBeInTheDocument();
    expect(screen.getByText('500,00 €')).toBeInTheDocument();
    expect(screen.getByText('1220,00 €')).toBeInTheDocument();
    expect(screen.getByText(/No van a la conjunta/)).toBeInTheDocument();
  });

  it('«Ya está transferido» marca la aportación conjunta del mes preparado desde Inicio', async () => {
    mocks.fundPlanning.mockResolvedValue({ id: 'plan-1' });
    const user = userEvent.setup();
    renderWithClient(<ContributionCard
      data={{ household: { ...household, id: 'home' }, planning: { id: 'plan-1', stateVersion: 3, contributions: [
        { householdPersonId: 'p2', personName: 'Luis', canConfirmPersonal: true, standardHouseholdCents: 70_000, temporaryAdjustmentCents: 0, personalExpenseCents: 0, funding: { commonConfirmed: false }, extraFunding: { agreedCents: 0, pendingCents: 0 } },
      ] } }}
      month="2026-11"
      monthLabel="noviembre de 2026"
    />);
    await user.click(screen.getByRole('button', { name: 'Ya está transferido' }));
    await waitFor(() => expect(mocks.fundPlanning).toHaveBeenCalledWith({ householdId: 'home', planningId: 'plan-1', scope: 'HOUSEHOLD', expectedVersion: 3 }));
  });

  it('sin preparar el mes no ofrece marcar la transferencia', () => {
    renderWithClient(<ContributionCard
      data={{ household, planning: null, viewerPersonId: 'p2', budget: { readiness: { ready: true }, contributions: [
        { personId: 'p2', personName: 'Luis', standardHouseholdCents: 16_792, personalExpenseCents: 0 },
      ] } }}
      month="2026-11"
      monthLabel="noviembre de 2026"
    />);
    expect(screen.queryByRole('button', { name: 'Ya está transferido' })).not.toBeInTheDocument();
  });

  it('cuando la conjunta ya está transferida solo queda lo extra pendiente', () => {
    renderWithClient(<ContributionCard
      data={{ household, planning: { contributions: [
        { householdPersonId: 'p2', personName: 'Luis', canConfirmPersonal: true, standardHouseholdCents: 70_000, temporaryAdjustmentCents: 0, personalExpenseCents: 0, funding: { commonConfirmed: true }, extraFunding: { agreedCents: 5_000, pendingCents: 5_000 } },
      ] } }}
      month="2026-11"
      monthLabel="noviembre de 2026"
    />);
    expect(screen.getByText('750,00 €')).toBeInTheDocument();
    expect(screen.getByText('Te queda por transferir 50,00 €.')).toBeInTheDocument();
  });

  it('sin preparar el mes estima solo la parte de la conjunta, sin los gastos personales', () => {
    renderWithClient(<ContributionCard
      data={{ household, planning: null, viewerPersonId: 'p2', budget: { readiness: { ready: true }, contributions: [
        { personId: 'p1', personName: 'Ana', standardHouseholdCents: 11_194, personalExpenseCents: 0 },
        { personId: 'p2', personName: 'Luis', standardHouseholdCents: 16_792, personalExpenseCents: 3_850 },
      ] } }}
      month="2026-11"
      monthLabel="noviembre de 2026"
    />);
    expect(screen.getByText('167,92 €')).toBeInTheDocument();
    expect(screen.getByText('279,86 €')).toBeInTheDocument();
    expect(screen.getByText('38,50 €')).toBeInTheDocument();
    expect(screen.queryByText('206,42 €')).not.toBeInTheDocument();
    expect(screen.getByText(/Estimación con los gastos de hoy/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Preparar el mes' })).toHaveAttribute('href', '/planificacion?mes=2026-11');
  });
});

describe('Inicio: pagos de hoy y atrasados', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.registerPayment.mockResolvedValue({ payment: { id: 'payment-1' } });
  });

  const data = {
    household,
    calculationDate: '2026-11-06',
    upcomingPayments: [
      { sourceType: 'RECURRING_EXPENSE', expenseId: 'kia', name: 'Seguro Kia', dueDate: '2026-11-02', amountCents: 41_000 },
      { sourceType: 'PURCHASE_INSTALLMENT', purchaseId: 'tv', name: 'Televisor · Cuota 2/10', dueDate: '2026-11-06', amountCents: 9_900 },
      { sourceType: 'RECURRING_EXPENSE', expenseId: 'gym', name: 'Gym', dueDate: '2026-11-09', amountCents: 3_500 },
    ],
  };

  it('marca un atrasado como pagado con un solo toque, con el importe previsto y fecha de hoy', async () => {
    const user = userEvent.setup();
    renderWithClient(<DuePaymentsCard data={data} householdId="household-1" />);

    expect(screen.getByText(/Venció hace 4 días/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Marcar Seguro Kia como pagado hoy por 410,00/ }));

    await waitFor(() => expect(mocks.registerPayment).toHaveBeenCalledWith({
      householdId: 'household-1',
      expenseId: 'kia',
      body: expect.objectContaining({
        status: 'PAID', actualAmountCents: 41_000, paymentDate: '2026-11-06', dueDate: '2026-11-02',
        nextAmountDecision: 'KEEP_PREVIOUS',
      }),
    }));
    expect(await screen.findByRole('status')).toHaveTextContent('Pagado');
  });

  it('agrupa varios meses atrasados del mismo gasto y los paga en orden', async () => {
    const user = userEvent.setup();
    renderWithClient(<DuePaymentsCard
      data={{ household, calculationDate: '2026-11-24', upcomingPayments: [
        { sourceType: 'RECURRING_EXPENSE', expenseId: 'srv', name: 'Servidor', dueDate: '2026-09-05', pendingDueDates: ['2026-09-05', '2026-10-05', '2026-11-05'], amountCents: 1_800 },
      ] }}
      householdId="household-1"
    />);

    expect(screen.getByText('3 vencimientos sin pagar · desde el 5 sept 2026')).toBeInTheDocument();
    expect(screen.getByText('54,00 €', { exact: false })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Marcar los 3 vencimientos de Servidor como pagados/ }));

    await waitFor(() => expect(mocks.registerPayment).toHaveBeenCalledTimes(3));
    expect(mocks.registerPayment.mock.calls.map(([call]) => call.body.dueDate)).toEqual(['2026-09-05', '2026-10-05', '2026-11-05']);
    expect(await screen.findByRole('status')).toHaveTextContent('Pagado');
  });

  it('con varios atrasados permite pagar solo el más antiguo', async () => {
    const user = userEvent.setup();
    renderWithClient(<DuePaymentsCard
      data={{ household, calculationDate: '2026-11-24', upcomingPayments: [
        { sourceType: 'RECURRING_EXPENSE', expenseId: 'srv', name: 'Servidor', dueDate: '2026-09-05', pendingDueDates: ['2026-09-05', '2026-10-05'], amountCents: 1_800 },
      ] }}
      householdId="household-1"
    />);

    await user.click(screen.getByRole('button', { name: 'Solo el del 5 sept 2026' }));
    await waitFor(() => expect(mocks.registerPayment).toHaveBeenCalledTimes(1));
    expect(mocks.registerPayment.mock.calls[0][0].body.dueDate).toBe('2026-09-05');
  });

  it('las cuotas de compras llevan a su detalle y los próximos días solo se listan', () => {
    renderWithClient(<DuePaymentsCard data={data} householdId="household-1" />);
    expect(screen.getByRole('link', { name: 'Ver cuota' })).toHaveAttribute('href', '/compras/tv');
    expect(screen.queryByRole('button', { name: /Gym/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Gym \(vence en 3 días\)/)).toBeInTheDocument();
  });

  it('dice claramente cuando no hay nada pendiente', () => {
    renderWithClient(<DuePaymentsCard data={{ household, calculationDate: '2026-11-06', upcomingPayments: [] }} householdId="h" />);
    expect(screen.getByText('No tienes nada pendiente para hoy.')).toBeInTheDocument();
  });

  it('etiquetas de vencimiento legibles', () => {
    expect(dueLabel('2026-11-06', '2026-11-06')).toBe('Vence hoy');
    expect(dueLabel('2026-11-07', '2026-11-06')).toBe('Vence mañana');
    expect(dueLabel('2026-11-05', '2026-11-06')).toBe('Venció ayer');
  });
});
