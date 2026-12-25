import { GuaranteeContext } from '../guarantees.js';
import { isPlainObject } from '../utils.js';
import { isStageProvenErrorFree } from './guarantee-guards.js';
import {
    combineConjuncts,
    decomposeFilterIntoConjuncts,
    getStageSpec,
} from './helpers.js';

export interface GroupFilterPushdownProof
{
    prefilterStage: { $match: Record<string, any> };
    postfilterStage: { $match: Record<string, any> } | null;
}

const NULL_PROPAGATING_UNARY_OPS = new Set([
    '$year',
    '$month',
    '$dayOfMonth',
    '$dayOfWeek',
    '$dayOfYear',
    '$hour',
    '$minute',
    '$second',
    '$millisecond',
    '$isoDayOfWeek',
    '$isoWeek',
    '$isoWeekYear',
    '$week',
    '$abs',
    '$ceil',
    '$floor',
    '$trunc',
    '$sqrt',
    '$ln',
    '$log10',
    '$exp',
    '$sin',
    '$cos',
    '$tan',
    '$asin',
    '$acos',
    '$atan',
    '$sinh',
    '$cosh',
    '$tanh',
    '$asinh',
    '$acosh',
    '$atanh',
    '$degreesToRadians',
    '$radiansToDegrees',
    '$toInt',
    '$toLong',
    '$toDouble',
    '$toDecimal',
    '$toDate',
    '$toObjectId',
    '$toString',
    '$toBool'
]);

const EMPTY_STRING_ON_NULL_UNARY_OPS = new Set([
    '$toUpper',
    '$toLower'
]);

function isNonNullScalar( val: unknown, rejectEmptyString: boolean ): boolean
{
    if( typeof val === 'string' )
    {
        return rejectEmptyString ? val.length > 0 : true;
    }

    return typeof val === 'number'
        || typeof val === 'boolean'
        || val instanceof Date;
}

function conditionRejectsNullByOp( op: string, condition: unknown ): boolean
{
    return NULL_PROPAGATING_UNARY_OPS.has( op )
        ? conditionRejectsNull( condition )
        : conditionRejectsNullAndEmpty( condition );
}

function isSupportedComputedUnaryOp( op: string ): boolean
{
    return NULL_PROPAGATING_UNARY_OPS.has( op ) || EMPTY_STRING_ON_NULL_UNARY_OPS.has( op );
}

function conditionRejectsNull( condition: unknown ): boolean
{
    if( isNonNullScalar( condition, false ))
    {
        return true;
    }

    if( !isPlainObject( condition ))
    {
        return false;
    }

    if( '$ne' in condition && condition.$ne === null )
    {
        return true;
    }

    if( '$eq' in condition && isNonNullScalar( condition.$eq, false ))
    {
        return true;
    }

    if(
        '$in' in condition
        && Array.isArray( condition.$in )
        && condition.$in.length > 0
        && condition.$in.every(( item ) => isNonNullScalar( item, false ))
    )
    {
        return true;
    }

    if(
        ( '$gt' in condition && isNonNullScalar( condition.$gt, false ))
        || ( '$gte' in condition && isNonNullScalar( condition.$gte, false ))
    )
    {
        return true;
    }

    return false;
}

function conditionRejectsNullAndEmpty( condition: unknown ): boolean
{
    if( isNonNullScalar( condition, true ))
    {
        return true;
    }

    if( !isPlainObject( condition ))
    {
        return false;
    }

    if( '$eq' in condition && isNonNullScalar( condition.$eq, true ))
    {
        return true;
    }

    if(
        '$in' in condition
        && Array.isArray( condition.$in )
        && condition.$in.length > 0
        && condition.$in.every(( item ) => isNonNullScalar( item, true ))
    )
    {
        return true;
    }

    if(
        ( '$gt' in condition && isNonNullScalar( condition.$gt, false ))
        || ( '$gte' in condition && isNonNullScalar( condition.$gte, true ))
    )
    {
        return true;
    }

    return false;
}

export function proveGroupFilterPushdown(
    groupStage: unknown,
    matchStage: unknown,
    context?: GuaranteeContext
): GroupFilterPushdownProof | null
{
    if( context?.strictErrors && !isStageProvenErrorFree( groupStage ))
    {
        return null;
    }

    const groupSpec = getStageSpec<Record<string, any>>( groupStage, '$group' );
    const matchSpec = getStageSpec<Record<string, any>>( matchStage, '$match' );

    if( !groupSpec || !matchSpec || !( '_id' in groupSpec ))
    {
        return null;
    }

    const conjuncts = decomposeFilterIntoConjuncts( matchSpec );

    const idSpec = groupSpec._id;
    const prefilterConjuncts: Record<string, any>[] = [];
    const postfilterConjuncts: Record<string, any>[] = [];
    let hasIdCondition = false;

    // Inspect _id specification
    if(
        typeof idSpec === 'string'
        && idSpec.startsWith( '$' )
        && !idSpec.startsWith( '$$' )
        && idSpec.length > 1
    )
    {
        const sourceField = idSpec.slice( 1 );

        for( const conjunct of conjuncts )
        {
            const entries = Object.entries( conjunct );
            const [ key, val ] = entries[ 0 ]!;

            if( key === '_id' )
            {
                prefilterConjuncts.push( { [ sourceField ]: val } );
                hasIdCondition = true;
            }
            else if( key.startsWith( '_id.' ))
            {
                const sub = key.slice( 4 );
                prefilterConjuncts.push( { [ `${ sourceField }.${ sub }` ]: val } );
                hasIdCondition = true;
            }
            else if( key === '$or' && Array.isArray( val ) && val.length > 0 )
            {
                const pushedBranches: Record<string, any>[] = [];
                let allBranchesPureId = true;

                for( const branch of val )
                {
                    if( !isPlainObject( branch ))
                    {
                        allBranchesPureId = false;
                        break;
                    }

                    const branchProof = proveGroupFilterPushdown( groupStage, { $match: branch }, context );
                    if( !branchProof || branchProof.postfilterStage !== null )
                    {
                        allBranchesPureId = false;
                        break;
                    }

                    pushedBranches.push( branchProof.prefilterStage.$match );
                }

                if( allBranchesPureId )
                {
                    prefilterConjuncts.push({ $or: pushedBranches });
                    hasIdCondition = true;
                }
                else
                {
                    postfilterConjuncts.push( conjunct );
                }
            }
            else
            {
                postfilterConjuncts.push( conjunct );
            }
        }
    }
    else if( isPlainObject( idSpec ))
    {
        const idKeys = Object.keys( idSpec );
        const directFieldMap = new Map<string, string>();
        const computedFieldMap = new Map<string, { field: string; op: string }>();
        let isValidComposite = idKeys.length > 0 && !idKeys.some(( k ) => k.startsWith( '$' ));

        if( isValidComposite )
        {
            for( const k of idKeys )
            {
                const subSpec = idSpec[ k ];

                if(
                    typeof subSpec === 'string'
                    && subSpec.startsWith( '$' )
                    && !subSpec.startsWith( '$$' )
                    && subSpec.length > 1
                )
                {
                    directFieldMap.set( k, subSpec.slice( 1 ));
                }
                else if( isPlainObject( subSpec ))
                {
                    const subOpKeys = Object.keys( subSpec );
                    const subOp = subOpKeys.length === 1 ? subOpKeys[ 0 ]! : '';
                    const subOpArg = isSupportedComputedUnaryOp( subOp )
                        ? subSpec[ subOp ]
                        : null;

                    if(
                        typeof subOpArg === 'string'
                        && subOpArg.startsWith( '$' )
                        && !subOpArg.startsWith( '$$' )
                        && subOpArg.length > 1
                    )
                    {
                        computedFieldMap.set( k, { field: subOpArg.slice( 1 ), op: subOp });
                    }
                    else
                    {
                        isValidComposite = false;
                        break;
                    }
                }
                else
                {
                    isValidComposite = false;
                    break;
                }
            }
        }

        if( isValidComposite && computedFieldMap.size === 0 )
        {
            for( const conjunct of conjuncts )
            {
                const entries = Object.entries( conjunct );
                const [ key, val ] = entries[ 0 ]!;

                if( key.startsWith( '_id.' ))
                {
                    const rest = key.slice( 4 );
                    const dotIdx = rest.indexOf( '.' );
                    const subKey = dotIdx === -1 ? rest : rest.slice( 0, dotIdx );
                    const subPath = dotIdx === -1 ? '' : rest.slice( dotIdx );

                    if( directFieldMap.has( subKey ))
                    {
                        const sourceField = directFieldMap.get( subKey )! + subPath;
                        prefilterConjuncts.push( { [ sourceField ]: val } );
                        hasIdCondition = true;
                    }
                    else
                    {
                        return null;
                    }
                }
                else if( key === '_id' )
                {
                    if( isPlainObject( val ))
                    {
                        const valEntries = Object.entries( val );

                        if( valEntries.length === 0 || valEntries.some(([ k ]) => k.startsWith( '$' )))
                        {
                            return null;
                        }

                        for( const [ subKey, subVal ] of valEntries )
                        {
                            if( directFieldMap.has( subKey ))
                            {
                                if( subVal === null )
                                {
                                    continue;
                                }

                                const sourceField = directFieldMap.get( subKey )!;
                                const isLiteralOpDoc = (
                                    isPlainObject( subVal )
                                    && Object.keys( subVal ).some(( k ) => k.startsWith( '$' ))
                                );

                                prefilterConjuncts.push(
                                    isLiteralOpDoc
                                        ? { [ sourceField ]: { $eq: subVal } }
                                        : { [ sourceField ]: subVal }
                                );
                                hasIdCondition = true;
                            }
                            else
                            {
                                return null;
                            }
                        }

                        postfilterConjuncts.push( conjunct );
                    }
                    else
                    {
                        return null;
                    }
                }
                else
                {
                    postfilterConjuncts.push( conjunct );
                }
            }
        }
        else if( isValidComposite && computedFieldMap.size > 0 )
        {
            const nullRejectedSources = new Set<string>();

            for( const conjunct of conjuncts )
            {
                const entries = Object.entries( conjunct );
                const [ key, val ] = entries[ 0 ]!;

                if( key.startsWith( '_id.' ))
                {
                    const rest = key.slice( 4 );
                    const dotIdx = rest.indexOf( '.' );
                    const subKey = dotIdx === -1 ? rest : rest.slice( 0, dotIdx );
                    const subPath = dotIdx === -1 ? '' : rest.slice( dotIdx );

                    if( directFieldMap.has( subKey ))
                    {
                        const sourceField = directFieldMap.get( subKey )! + subPath;
                        prefilterConjuncts.push( { [ sourceField ]: val } );
                        hasIdCondition = true;
                    }
                    else if( computedFieldMap.has( subKey ))
                    {
                        const computed = computedFieldMap.get( subKey )!;

                        if( dotIdx === -1 && conditionRejectsNullByOp( computed.op, val ))
                        {
                            const sourceField = computed.field;

                            if( !nullRejectedSources.has( sourceField ))
                            {
                                nullRejectedSources.add( sourceField );
                                prefilterConjuncts.push( { [ sourceField ]: { $exists: true, $ne: null } } );
                            }

                            hasIdCondition = true;
                        }

                        postfilterConjuncts.push( conjunct );
                    }
                    else
                    {
                        return null;
                    }
                }
                else
                {
                    postfilterConjuncts.push( conjunct );
                }
            }
        }
        else
        {
            // Computed expression like { $toUpper: '$dept' }
            const opKeys = Object.keys( idSpec );
            const op = opKeys.length === 1 ? opKeys[ 0 ]! : '';

            if( isSupportedComputedUnaryOp( op ))
            {
                const opArg = idSpec[ op ];

                if(
                    typeof opArg === 'string'
                    && opArg.startsWith( '$' )
                    && !opArg.startsWith( '$$' )
                    && opArg.length > 1
                )
                {
                    const sourceField = opArg.slice( 1 );
                    let hasNullRejectingId = false;

                    for( const conjunct of conjuncts )
                    {
                        const entries = Object.entries( conjunct );
                        const [ key, val ] = entries[ 0 ]!;

                        if( key === '_id' && conditionRejectsNullByOp( op, val ))
                        {
                            hasNullRejectingId = true;
                        }
                    }

                    if( !hasNullRejectingId )
                    {
                        return null;
                    }

                    prefilterConjuncts.push( { [ sourceField ]: { $exists: true, $ne: null } } );
                    hasIdCondition = true;
                    postfilterConjuncts.push( ...conjuncts );
                }
                else
                {
                    return null;
                }
            }
            else
            {
                return null;
            }
        }
    }
    else
    {
        return null;
    }

    if( !hasIdCondition )
    {
        return null;
    }

    const postfilterStage = (
        postfilterConjuncts.length > 0
            ? { $match: combineConjuncts( postfilterConjuncts ) }
            : null
    );

    return {
        prefilterStage: { $match: combineConjuncts( prefilterConjuncts ) },
        postfilterStage,
    };
}
