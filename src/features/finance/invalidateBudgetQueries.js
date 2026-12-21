import { queryKeys } from '../../api/queryKeys';

// Prefixes also refresh every date/balance variant of the simulator/dashboard.
export function invalidateBudgetQueries(queryClient, householdId) {
  return Promise.all([
    queryKeys.budget(householdId),
    queryKeys.budgetMarginPreferences(householdId),
    queryKeys.invoiceStatistics(householdId),
    queryKeys.variableStatistics(householdId),
    ['dashboard', householdId],
    ['calendar', householdId],
    ['simulation', householdId],
    ['plannings', householdId],
    queryKeys.monthlyPlanning.all(householdId),
    // The household carries the noted joint balance shown in Cuentas.
    queryKeys.households.all(),
  ].map((queryKey) => queryClient.invalidateQueries({ queryKey })));
}
