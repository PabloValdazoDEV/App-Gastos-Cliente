import { useQuery } from '@tanstack/react-query';

import { http } from '../../api/client';

/*
 * Optional services switched on in this server (email reminders, receipt
 * analysis…). While unknown, or with an older server without the endpoint,
 * every feature counts as available so nothing disappears by mistake: only an
 * explicit `false` hides a control.
 */
export function useServerFeatures() {
  const query = useQuery({
    queryKey: ['serverFeatures'],
    queryFn: () => http.get('/features'),
    staleTime: 10 * 60 * 1000,
    retry: false,
  });
  const data = query.data ?? {};
  return {
    email: data.email !== false,
    webPush: data.webPush !== false,
    receiptAnalysis: data.receiptAnalysis !== false,
  };
}
