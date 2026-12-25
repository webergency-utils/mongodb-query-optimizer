import { optimizeFilter, optimizeFilterWithReport, type FilterOptimizationReport } from './filter-optimizer';
import { OptimizerOptions } from './guarantees';
import
{
    optimizePipelineWithProductionRegistry,
    optimizePipelineWithReport,
    type PassTraceEntry,
    type PipelineOptimizationReport
}
from './passes/registry';

export { optimizeFilter, optimizeFilterWithReport, optimizePipelineWithReport };
export type { OptimizerOptions, FilterOptimizationReport, PipelineOptimizationReport, PassTraceEntry };
export { getStageInfo } from './analyzer';
export { toAbstractQuery, formatAbstractQuery, hashAbstractQuery } from './abstract-query';
export type { ToAbstractQueryOptions, FormatAbstractQueryOptions } from './abstract-query';

/**
 * Optimizes an aggregation pipeline. With no options, field order inside output
 * documents may change and a failing query may fail differently or succeed.
 * Pipelines ending in `$out` or `$merge` are always strict about errors.
 */
export function optimizePipeline<T = any>( pipeline: any[], options?: OptimizerOptions ): T[]
{
    try
    {
        if( !Array.isArray( pipeline ))
        {
            return pipeline as unknown as T[];
        }

        return optimizePipelineWithProductionRegistry( pipeline, options );
    }
    catch
    {
        return pipeline;
    }
}

