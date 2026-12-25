import { DEFAULT_GUARANTEE_CONTEXT, GuaranteeContext } from '../guarantees.js';
import { PipelinePass } from './types.js';
import
{
    proveCorrelatedLookupEqualityNormalization,
    proveExprToNativeMatch
}
from './expr-normalization-proofs.js';
import { isMatchStage } from './helpers.js';

export class ExprMatchNormalizationPass implements PipelinePass
{
    readonly name                = 'expr-match-normalization';
    readonly stageTypes          = [ '$match', '$lookup' ] as const;
    readonly #requireScalarFields: boolean;

    constructor( requireScalarFields = false )
    {
        this.#requireScalarFields = requireScalarFields;
    }

    execute( pipeline: any[], context: GuaranteeContext = DEFAULT_GUARANTEE_CONTEXT ): any[]
    {
        const scalarSize = context.scalarFields?.size ?? 0;

        if( this.#requireScalarFields && scalarSize === 0 )
        {
            return pipeline;
        }

        const allowedScalarFields = scalarSize > 0
            ? context.scalarFields
            : undefined;

        const result: any[] = [];

        for( const stage of pipeline )
        {
            if( isMatchStage( stage ) && '$expr' in stage.$match )
            {
                const normalized = proveExprToNativeMatch( stage.$match.$expr, allowedScalarFields );
                if( normalized )
                {
                    const rest: Record<string, any> = {};
                    let hasCollision = false;

                    for( const [ k, v ] of Object.entries( stage.$match ))
                    {
                        if( k !== '$expr' )
                        {
                            if( k in normalized )
                            {
                                hasCollision = true;
                                break;
                            }

                            rest[ k ] = v;
                        }
                    }

                    if( !hasCollision )
                    {
                        result.push({
                            $match: {
                                ...rest,
                                ...normalized
                            }
                        });
                        continue;
                    }
                }
            }

            const normalizedLookup = proveCorrelatedLookupEqualityNormalization( stage, allowedScalarFields );
            if( normalizedLookup )
            {
                result.push( normalizedLookup );
                continue;
            }

            result.push( stage );
        }

        return result;
    }
}
