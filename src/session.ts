export interface OptimizationSession
{
    readonly acyclicObjects         : WeakSet<object>
    readonly rewriteSafeBsonArrays  : WeakSet<object>
    readonly dedupedArrays          : WeakSet<object>
    readonly fixedPointFilters      : WeakSet<object>
    readonly filterRewriteSafe      : WeakMap<object, boolean>
    readonly filterSummary          : WeakMap<object, any>
    readonly stageSemantics         : WeakMap<object, any>
    readonly singleStageEntry       : WeakMap<object, readonly [ string, unknown ] | null>
    readonly filterConjuncts        : WeakMap<object, Record<string, unknown>[]>
}

let activeSession: OptimizationSession | null = null;

export function getActiveSession(): OptimizationSession | null
{
    return activeSession;
}

export function withOptimizationSession<T>( run: () => T ): T
{
    if( activeSession !== null )
    {
        return run();
    }

    activeSession =
    {
        acyclicObjects          : new WeakSet<object>(),
        rewriteSafeBsonArrays   : new WeakSet<object>(),
        dedupedArrays           : new WeakSet<object>(),
        fixedPointFilters       : new WeakSet<object>(),
        filterRewriteSafe       : new WeakMap<object, boolean>(),
        filterSummary           : new WeakMap<object, any>(),
        stageSemantics          : new WeakMap<object, any>(),
        singleStageEntry        : new WeakMap<object, readonly [ string, unknown ] | null>(),
        filterConjuncts         : new WeakMap<object, Record<string, unknown>[]>()
    };

    try
    {
        return run();
    }
    finally
    {
        activeSession = null;
    }
}
