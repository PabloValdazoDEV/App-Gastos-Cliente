import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../api/client', () => ({ http: { get: mocks.get } }));

import { useServerFeatures } from './useServerFeatures';

function render() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderHook(() => useServerFeatures(), {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
}

describe('useServerFeatures', () => {
  it('solo oculta lo que el servidor dice explícitamente que está apagado', async () => {
    mocks.get.mockResolvedValue({ email: false, webPush: true, receiptAnalysis: false });
    const { result } = render();
    await waitFor(() => expect(result.current.email).toBe(false));
    expect(result.current).toEqual({ email: false, webPush: true, receiptAnalysis: false });
  });

  it('con un servidor antiguo sin el endpoint no oculta nada', async () => {
    mocks.get.mockRejectedValue({ status: 404 });
    const { result } = render();
    await waitFor(() => expect(mocks.get).toHaveBeenCalled());
    expect(result.current).toEqual({ email: true, webPush: true, receiptAnalysis: true });
  });
});
