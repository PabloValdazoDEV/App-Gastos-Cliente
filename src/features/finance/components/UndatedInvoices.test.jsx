import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  invoiceScheduleSuggestions: vi.fn(),
  createInvoiceSchedule: vi.fn(),
  success: vi.fn(),
}));

vi.mock('../financeService', () => ({ financeService: mocks }));
vi.mock('react-hot-toast', () => ({ default: { success: mocks.success } }));

import { UndatedInvoices } from './UndatedInvoices';

const gas = {
  key: 'gas:HOUSEHOLD:', categoryId: 'gas', name: 'Gas', scope: 'HOUSEHOLD', personalPersonId: null,
  estimate: { amountCents: 5_000, basedOn: 3 },
  suggestion: { frequency: 'BIMONTHLY', intervalMonths: null, nextExpectedDate: '2027-02-12' },
};

function renderBlock(props = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><UndatedInvoices currency="EUR" householdId="h1" {...props} /></QueryClientProvider>);
}

describe('UndatedInvoices', () => {
  it('enseña la factura sin fecha con su ritmo y la añade al calendario con un toque', async () => {
    mocks.invoiceScheduleSuggestions.mockResolvedValue([gas]);
    mocks.createInvoiceSchedule.mockResolvedValue({ id: 's1' });
    renderBlock();

    expect(await screen.findByRole('heading', { name: 'Suministros sin fecha' })).toBeInTheDocument();
    expect(screen.getByText(/Bimestral · próxima hacia el/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Añadir al calendario' }));

    await waitFor(() => expect(mocks.createInvoiceSchedule).toHaveBeenCalledWith({
      householdId: 'h1',
      body: expect.objectContaining({ categoryId: 'gas', frequency: 'BIMONTHLY', nextExpectedDate: '2027-02-12', scope: 'HOUSEHOLD' }),
    }));
    expect(mocks.success).toHaveBeenCalled();
  });

  it('no ocupa sitio si todas las facturas tienen fecha o el filtro las oculta', async () => {
    mocks.invoiceScheduleSuggestions.mockResolvedValue([gas]);
    const { container } = renderBlock({ scope: 'PERSONAL' });
    await waitFor(() => expect(mocks.invoiceScheduleSuggestions).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
