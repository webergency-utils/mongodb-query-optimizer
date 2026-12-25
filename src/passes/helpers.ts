import { getActiveSession } from '../session.js';
import { hasSingleKey, isEqual, isPlainObject } from '../utils.js';

export function getSingleStageEntry( stage: unknown ): readonly [ string, unknown ] | null
{
    if( !isPlainObject( stage )){ return null }

    const cache = getActiveSession()?.singleStageEntry;

    if( cache !== undefined )
    {
        const cached = cache.get( stage );

        if( cached !== undefined ){ return cached }
    }

    let singleKey: string | undefined;

    for( const key in stage )
    {
        if( singleKey !== undefined )
        {
            cache?.set( stage, null );

            return null;
        }

        singleKey = key;
    }

    if( singleKey === undefined )
    {
        cache?.set( stage, null );

        return null;
    }

    const entry = [ singleKey, ( stage as Record<string, unknown> )[ singleKey ] ] as const;
    cache?.set( stage, entry );

    return entry;
}

export function getStageSpec<T = Record<string, unknown>>( stage: unknown, op: string ): T | null
{
    if( !isPlainObject( stage ) || !( op in stage ) || !hasSingleKey( stage ))
    {
        return null;
    }

    const spec = ( stage as Record<string, unknown> )[ op ];

    return isPlainObject( spec ) ? ( spec as T ) : null;
}

export function isMatchStage( stage: unknown ): stage is { readonly $match: Record<string, unknown> }
{
    return getStageSpec( stage, '$match' ) !== null;
}

export function isSingleKeyStage( stage: unknown, op: string ): boolean
{
    return isPlainObject( stage ) && ( op in stage ) && hasSingleKey( stage );
}

export function decomposeFilterIntoConjuncts( filter: Record<string, unknown> ): Record<string, unknown>[]
{
    const cache = getActiveSession()?.filterConjuncts;

    if( cache !== undefined )
    {
        const cached = cache.get( filter );

        if( cached !== undefined )
        {
            return [ ...cached ];
        }
    }

    if( !( '$and' in filter ) && hasSingleKey( filter ))
    {
        cache?.set( filter, [ filter ] );

        return [ filter ];
    }

    const conjuncts: Record<string, unknown>[] = [];

    for( const key in filter )
    {
        const value = filter[ key ];

        if( key === '$and' && Array.isArray( value ))
        {
            for( const branch of value )
            {
                if( isPlainObject( branch ))
                {
                    const subConjuncts = decomposeFilterIntoConjuncts( branch );

                    if( subConjuncts.length > 0 )
                    {
                        conjuncts.push( ...subConjuncts );
                    }
                    else
                    {
                        conjuncts.push( branch );
                    }
                }
                else
                {
                    conjuncts.push( branch as Record<string, unknown> );
                }
            }
        }
        else
        {
            conjuncts.push( { [ key ]: value } );
        }
    }

    cache?.set( filter, conjuncts );

    return [ ...conjuncts ];
}

export function combineConjuncts( conjuncts: readonly Record<string, unknown>[] ): Record<string, unknown>
{
    if( conjuncts.length === 0 ){ return {} }

    if( conjuncts.length === 1 ){ return { ...conjuncts[ 0 ] } }

    const merged: Record<string, unknown> = {};
    const seenKeys = new Set<string>();
    let hasCollision = false;

    for( const conjunct of conjuncts )
    {
        for( const key in conjunct )
        {
            if( seenKeys.has( key ))
            {
                hasCollision = true;
                break;
            }

            seenKeys.add( key );
        }

        if( hasCollision ){ break }
    }

    if( !hasCollision )
    {
        for( const conjunct of conjuncts )
        {
            Object.assign( merged, conjunct );
        }

        return merged;
    }

    return { $and: conjuncts.map(( conjunct ) => ({ ...conjunct })) };
}

function matchCoversPrefilter(
    matchSpec   : Record<string, unknown>,
    prefilter   : Record<string, unknown>
): boolean
{
    if( isEqual( matchSpec, prefilter ))
    {
        return true;
    }

    const prefilterEntries = Object.entries( prefilter );

    if(
        prefilterEntries.length > 0
        && prefilterEntries.every(
            ([ key, val ]) =>
                !key.startsWith( '$' )
                && key in matchSpec
                && isEqual( matchSpec[ key ], val )
        )
    )
    {
        return true;
    }

    if( Array.isArray( matchSpec.$and ))
    {
        return matchSpec.$and.some(
            ( clause ) => isPlainObject( clause ) && matchCoversPrefilter( clause, prefilter )
        );
    }

    return false;
}

export function hasPrecedingPrefilter(
    result      : readonly unknown[],
    prefilter   : Record<string, unknown>
): boolean
{
    for( let i = result.length - 1; i >= 0; i-- )
    {
        const candidate = result[ i ];

        if( isMatchStage( candidate ))
        {
            if( matchCoversPrefilter( candidate.$match, prefilter ))
            {
                return true;
            }

            continue;
        }

        if( isSingleKeyStage( candidate, '$project' ))
        {
            continue;
        }

        break;
    }

    return false;
}
