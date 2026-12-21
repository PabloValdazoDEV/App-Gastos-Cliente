// Mirrors the server's calculateFundingShortfall (fundingCheck.service.js):
// the planned contribution is added only when it has not been transferred yet.
export function fundingShortfall(basis, { balanceCents, contributionDone }) {
  const pendingContributionCents = contributionDone ? 0 : basis.plannedContributionCents;
  const availableCents = balanceCents + pendingContributionCents;
  const neededCents = basis.pendingThisMonthCents + basis.overdueCents + basis.reserveForLaterCents;
  return {
    pendingContributionCents,
    availableCents,
    neededCents,
    shortfallCents: Math.max(0, neededCents - availableCents),
    surplusCents: Math.max(0, availableCents - neededCents),
  };
}

// Split by contribution percentage like the server's splitAmount: each person
// gets the rounded-down share and leftover cents go to the largest remainders.
export function splitByContribution(amountCents, contributions) {
  const totalBps = contributions.reduce((sum, item) => sum + item.contributionBps, 0);
  if (!totalBps) return [];
  const shares = contributions.map((item, index) => {
    const numerator = amountCents * item.contributionBps;
    return {
      personId: item.personId,
      personName: item.personName,
      amountCents: Math.floor(numerator / totalBps),
      remainder: numerator % totalBps,
      index,
    };
  });
  let centsLeft = amountCents - shares.reduce((sum, item) => sum + item.amountCents, 0);
  const order = [...shares].sort((left, right) => right.remainder - left.remainder || left.index - right.index);
  for (let index = 0; centsLeft > 0; index += 1, centsLeft -= 1) {
    order[index % order.length].amountCents += 1;
  }
  return shares.map(({ personId, personName, amountCents: cents }) => ({ personId, personName, amountCents: cents }));
}
