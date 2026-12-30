const dimensions = ["global", "guild", "principal", "board", "socket"];

function scopeKey(resourceClass, profileRef, scope, dimension) {
  const value = dimension === "global" ? "*" : scope[`${dimension}Ref`];
  return JSON.stringify([resourceClass, profileRef, dimension, value]);
}

/**
 * Simulate a set of admissions against private accounting copies. This helper
 * intentionally makes no reservation and never changes the supplied snapshots.
 */
export function createResourceBatchEvaluator(evaluateResourceAdmission) {
  return function evaluateResourceBatch({ profiles, demands, accounting }) {
    const proposedUsage = new Map();
    const usageByScope = new Map();

    for (const demand of demands) {
      const profile = profiles.find(
        (candidate) =>
          candidate.resourceClass === demand.resourceClass &&
          candidate.profileRef === demand.profileRef,
      );
      const source = accounting.find(
        (candidate) =>
          candidate.resourceClass === demand.resourceClass &&
          candidate.profileRef === demand.profileRef &&
          dimensions.slice(1).every(
            (dimension) => candidate.scope[`${dimension}Ref`] === demand.scope[`${dimension}Ref`],
          ),
      );
      const privateAccounting = source && {
        ...source,
        scope: { ...source.scope },
        used: { ...source.used },
      };

      if (privateAccounting) {
        for (const dimension of dimensions) {
          if (privateAccounting.used[dimension] !== null) {
            privateAccounting.used[dimension] +=
              proposedUsage.get(
                scopeKey(
                  demand.resourceClass,
                  demand.profileRef,
                  demand.scope,
                  dimension,
                ),
              ) ?? 0;
          }
        }
      }

      const decision = evaluateResourceAdmission(profile, demand, privateAccounting);
      if (!decision.ok) return { decision };

      const usageKey = JSON.stringify([
        demand.resourceClass,
        demand.profileRef,
        demand.scope.guildRef,
        demand.scope.principalRef,
        demand.scope.boardRef,
        demand.scope.socketRef,
      ]);
      const previousUsage = usageByScope.get(usageKey);
      usageByScope.set(usageKey, {
        resourceClass: demand.resourceClass,
        profileRef: demand.profileRef,
        scope: { ...demand.scope },
        amount: (previousUsage?.amount ?? 0) + demand.amount,
      });
      for (const dimension of dimensions) {
        if (profile.limits[dimension] !== null) {
          const key = scopeKey(demand.resourceClass, demand.profileRef, demand.scope, dimension);
          proposedUsage.set(key, (proposedUsage.get(key) ?? 0) + demand.amount);
        }
      }
    }

    return {
      decision: { ok: true },
      proposedUsage: [...usageByScope.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([, usage]) => usage),
    };
  };
}
