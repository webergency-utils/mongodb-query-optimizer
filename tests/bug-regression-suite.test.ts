import { describe, expect, it } from 'vitest';
import { optimizePipeline } from './helpers/pre-gate-optimizer.js';
import
{
    formatAbstractQuery,
    hashAbstractQuery,
    optimizeFilter,
    optimizeFilterWithReport,
    optimizePipeline as prodOptimizePipeline,
    optimizePipelineWithReport,
    toAbstractQuery
}
from '../src/index.js';
import { proveGroupFilterPushdown } from '../src/passes/group-pushdown-proofs.js';
import { proveMatchPushdownAcrossStage } from '../src/passes/movement-proofs.js';
import { deduplicateBoundedArray } from '../src/utils.js';
import { runMockPipeline } from './helpers/mock-engine.js';

describe( 'Bug Regression Suite', () =>
{
    describe( 'Bug 3: Computed expression $group prefilter discards null groups', () =>
    {
        it( 'rejects pushdown when post-match targets null _id to preserve null groups', () =>
        {
            const group = {
                $group: {
                    _id: { $toUpper: '$dept' },
                    count: { $sum: 1 }
                }
            };
            const match = {
                $match: {
                    _id: null
                }
            };

            const proof = proveGroupFilterPushdown( group, match );
            expect( proof ).toBeNull();

            const pipeline = [ group, match ];
            const optimized = optimizePipeline( pipeline );
            expect( optimized ).toEqual(
            [
                { $project: { dept: 1, _id: 0 } },
                group,
                match
            ]);
        });

        it( 'rejects pushdown when post-match targets empty string _id', () =>
        {
            const group = {
                $group: {
                    _id: { $toUpper: '$dept' },
                    count: { $sum: 1 }
                }
            };
            const match = {
                $match: {
                    _id: ''
                }
            };

            const proof = proveGroupFilterPushdown( group, match );
            expect( proof ).toBeNull();
        });

        it( 'rejects pushdown when post-match only targets accumulator fields', () =>
        {
            const group = {
                $group: {
                    _id: { $toUpper: '$dept' },
                    count: { $sum: 1 }
                }
            };
            const match = {
                $match: {
                    count: { $gt: 1 }
                }
            };

            const proof = proveGroupFilterPushdown( group, match );
            expect( proof ).toBeNull();
        });

        it( 'rejects pushdown when post-match $ne is not null', () =>
        {
            const group = {
                $group: {
                    _id: { $toUpper: '$dept' },
                    count: { $sum: 1 }
                }
            };
            const match = {
                $match: {
                    _id: { $ne: 'SALES' }
                }
            };

            const proof = proveGroupFilterPushdown( group, match );
            expect( proof ).toBeNull();
        });

        it( 'rejects pushdown when post-match uses non-$ne object operator', () =>
        {
            const group = {
                $group: {
                    _id: { $toUpper: '$dept' },
                    count: { $sum: 1 }
                }
            };
            const match = {
                $match: {
                    _id: { $exists: true }
                }
            };

            const proof = proveGroupFilterPushdown( group, match );
            expect( proof ).toBeNull();
        });

        it( 'rejects $ne: null pushdown for $toUpper (since null maps to empty string)', () =>
        {
            const group = {
                $group: {
                    _id: { $toUpper: '$dept' },
                    count: { $sum: 1 }
                }
            };
            const match = {
                $match: {
                    _id: { $ne: null }
                }
            };

            expect( proveGroupFilterPushdown( group, match ) ).toBeNull();
        });

        it( 'allows pushdown when post-match explicitly requires $ne: null for null-propagating ops', () =>
        {
            const group = {
                $group: {
                    _id: { $year: '$createdAt' },
                    count: { $sum: 1 }
                }
            };
            const match = {
                $match: {
                    _id: { $ne: null }
                }
            };

            const proof = proveGroupFilterPushdown( group, match );
            expect( proof ).not.toBeNull();
            expect( proof?.prefilterStage ).toEqual({
                $match: {
                    createdAt: { $exists: true, $ne: null }
                }
            });
        });

        it( 'allows pushdown when post-match targets numeric or boolean _id', () =>
        {
            const groupNum = {
                $group: {
                    _id: { $abs: '$val' },
                    count: { $sum: 1 }
                }
            };
            expect( proveGroupFilterPushdown( groupNum, { $match: { _id: 10 } } )).not.toBeNull();
            expect( proveGroupFilterPushdown( groupNum, { $match: { _id: true } } )).not.toBeNull();
        });

        it( 'preserves null group output without data loss in pipeline execution', () =>
        {
            const data = [
                { _id: 1, dept: null, count: 1 },
                { _id: 2, count: 1 }
            ];

            const pipeline = [
                { $group: { _id: '$dept', total: { $sum: '$count' } } },
                { $match: { _id: null } }
            ];

            const optimized = optimizePipeline( pipeline );
            const originalResult = runMockPipeline( data, pipeline );
            const optimizedResult = runMockPipeline( data, optimized );

            expect( originalResult ).toEqual( [ { _id: null, total: 2 } ] );
            expect( optimizedResult ).toEqual( originalResult );
        });
    });

    describe( 'Bug 5: $addFields / $set alias pushdown with $exists filter', () =>
    {
        it( 'rejects match pushdown across $addFields when condition checks $exists', () =>
        {
            const addFields = {
                $addFields: {
                    status: '$info.state'
                }
            };
            const match = {
                $match: {
                    status: { $exists: true }
                }
            };

            const proof = proveMatchPushdownAcrossStage( addFields, match );
            expect( proof ).toBeNull();

            const pipeline = [ addFields, match ];
            const optimized = optimizePipeline( pipeline );
            expect( optimized ).toEqual( pipeline );
        });

        it( 'rejects match pushdown across $set when nested subpath checks $exists', () =>
        {
            const setStage = {
                $set: {
                    alias: '$source'
                }
            };
            const match = {
                $match: {
                    'alias.sub': { $exists: true }
                }
            };

            const proof = proveMatchPushdownAcrossStage( setStage, match );
            expect( proof ).toBeNull();
        });

        it( 'rejects match pushdown across $addFields when $and contains $exists on alias', () =>
        {
            const addFields = {
                $addFields: {
                    status: '$info.state'
                }
            };
            const match = {
                $match: {
                    $and: [
                        { status: { $exists: true } }
                    ]
                }
            };

            const proof = proveMatchPushdownAcrossStage( addFields, match );
            expect( proof ).toBeNull();
        });

        it( 'rejects match pushdown across $addFields when $or contains $exists on alias', () =>
        {
            const addFields = {
                $addFields: {
                    status: '$info.state'
                }
            };
            const match = {
                $match: {
                    $or: [
                        { status: { $exists: true } }
                    ]
                }
            };

            const proof = proveMatchPushdownAcrossStage( addFields, match );
            expect( proof ).toBeNull();
        });

        it( 'allows pushdown across $addFields when match condition does not use $exists', () =>
        {
            const addFields = {
                $addFields: {
                    status: '$info.state'
                }
            };
            const match = {
                $match: {
                    status: 'active'
                }
            };

            const proof = proveMatchPushdownAcrossStage( addFields, match );
            expect( proof ).not.toBeNull();
            expect( proof?.matchStage ).toEqual({
                $match: {
                    'info.state': 'active'
                }
            });
        });
    });

    describe( 'Bug 4 & Bug 2: Pipeline execution semantics preservation', () =>
    {
        it( 'preserves documents when $unwind processes single object operands', () =>
        {
            const data = [
                { _id: 1, items: { color: 'red' } }
            ];

            const pipeline = [
                { $unwind: '$items' },
                { $match: { 'items.color': 'red' } }
            ];

            const originalResult = runMockPipeline( data, pipeline );
            expect( originalResult ).toEqual( [ { _id: 1, items: { color: 'red' } } ] );
        });

        it( 'preserves multikey array group semantics under 1-to-1 group pushdown', () =>
        {
            const data = [
                { _id: 1, dept: 'Sales', amount: 10 },
                { _id: 2, dept: [ 'Sales', 'HR' ], amount: 50 }
            ];

            const pipeline = [
                { $group: { _id: '$dept', total: { $sum: '$amount' } } },
                { $match: { _id: 'Sales' } }
            ];

            const optimized = optimizePipeline( pipeline );
            const originalResult = runMockPipeline( data, pipeline );
            const optimizedResult = runMockPipeline( data, optimized );

            expect( optimizedResult ).toEqual( originalResult );
        });
    });

    describe( 'Deduplication collisions, large arrays, and stale cache regressions', () =>
    {
        it( 'does not collide plain objects with i0..i3 or distinct classes with toHexString()', () =>
        {
            const a = { i0: 1, i1: 2, i2: 3, i3: 4, role: 'admin' };
            const b = { i0: 1, i1: 2, i2: 3, i3: 4, role: 'user' };
            expect( deduplicateBoundedArray([ a, b ]) ).toEqual([ a, b ]);
            expect( optimizeFilter({ x: { $in: [ a, b ] } }).x.$in ).toEqual([ a, b ]);

            class FakeOid
            {
                _bsontype = 'ObjectId';
                toHexString(){ return 'aaaa' }
            }
            class FakeUuid
            {
                _bsontype = 'UUID';
                toHexString(){ return 'aaaa' }
            }
            const oid = new FakeOid();
            const uuid = new FakeUuid();
            expect( deduplicateBoundedArray([ oid, uuid ]) ).toEqual([ oid, uuid ]);
            expect( optimizeFilter({ x: { $in: [ oid, uuid ] } }).x.$in ).toHaveLength( 2 );

            const ninLarge = [ oid, ...Array.from({ length: 18 }, ( _, i ) => ({ k: i })) ];
            expect( optimizeFilter({ x: { $eq: uuid, $nin: ninLarge } }).x.$eq ).toBe( uuid );
        });

        it( 'handles >= 65536 distinct i0..i3 class instances without hanging', () =>
        {
            class Quad
            {
                _bsontype = 'ObjectId';
                constructor(
                    public i0: number,
                    public i1: number,
                    public i2: number,
                    public i3: number
                ){}
            }

            const items = Array.from({ length: 65537 }, ( _, i ) => new Quad( i & 0xff, ( i >> 8 ) & 0xff, ( i >> 16 ) & 0xff, 0 ));
            const deduped = deduplicateBoundedArray( items );
            expect( deduped ).toHaveLength( 65537 );
        });

        it( 'does not return stale results when caller mutates filters, arrays, or subpipelines', () =>
        {
            const filter = { a: { $in: [ 1, 2 ] } };
            expect( optimizeFilter( filter ) ).toEqual({ a: { $in: [ 1, 2 ] } });
            filter.a.$in.push( 2 );
            expect( optimizeFilter( filter ) ).toEqual({ a: { $in: [ 1, 2 ] } });

            const pipeline = [
                {
                    $lookup: {
                        from: 'orders',
                        as: 'orders',
                        pipeline: [ { $match: { status: 'open' } } ]
                    }
                }
            ];
            expect( prodOptimizePipeline( pipeline )[ 0 ].$lookup.pipeline ).toEqual([ { $match: { status: 'open' } } ]);
            pipeline[ 0 ].$lookup.pipeline.push({ $match: { active: true } } as any);
            expect( prodOptimizePipeline( pipeline )[ 0 ].$lookup.pipeline ).toEqual([ { $match: { status: 'open', active: true } } ]);
        });

        it( 'detects $exists:false contradictions and operator-only $elemMatch contradictions', () =>
        {
            expect( optimizeFilter({ a: { $exists: false, $gt: 1 } }) ).toEqual({ a: { $in: [] } });
            expect( optimizeFilter({ a: { $exists: false, $eq: 5 } }) ).toEqual({ a: { $in: [] } });
            expect( optimizeFilter({ a: { $exists: false, $in: [ 1, 2 ] } }) ).toEqual({ a: { $in: [] } });
            expect( optimizeFilter({ a: { $exists: false, $eq: null } }) ).toEqual({ a: { $exists: false, $eq: null } });
            expect( optimizeFilter({ a: { $elemMatch: { $gt: 10, $lt: 5 } } }) ).toEqual({ a: { $in: [] } });
        });
    });

    describe( '$setWindowFields and $replaceRoot/$replaceWith pushdowns', () =>
    {
        it( 'covers split, full, and rejection branches for $setWindowFields partition pushdown', () =>
        {
            const win = {
                $setWindowFields: {
                    partitionBy: '$tenant',
                    sortBy: { ts: 1 },
                    output: { running: { $sum: '$amount' } }
                }
            };

            // Full push
            expect( proveMatchPushdownAcrossStage( win, { $match: { tenant: 't1' } } ) ).toEqual({
                matchStage: { $match: { tenant: 't1' } }
            });

            // Split push (partition + computed output)
            expect( proveMatchPushdownAcrossStage( win, { $match: { tenant: 't1', running: { $gt: 10 } } } ) ).toEqual({
                matchStage: { $match: { tenant: 't1' } },
                residualStage: { $match: { running: { $gt: 10 } } }
            });

            // Rejected when no conjunct depends solely on partition (single and multi-conjunct)
            expect( proveMatchPushdownAcrossStage( win, { $match: { running: { $gt: 10 } } } ) ).toBeNull();
            expect( proveMatchPushdownAcrossStage( win, { $match: { running: { $gt: 10 }, other: 1 } } ) ).toBeNull();

            // Rejected when strictErrors, non-field partitionBy, writes partition field, or non-deterministic
            expect( proveMatchPushdownAcrossStage( win, { $match: { tenant: 't1' } }, { strictFieldOrder: false, strictErrors: true } ) ).toBeNull();
            expect( proveMatchPushdownAcrossStage(
                { $setWindowFields: { partitionBy: { $toLower: '$tenant' }, output: { n: { $sum: 1 } } } },
                { $match: { tenant: 't1' } }
            ) ).toBeNull();
            expect( proveMatchPushdownAcrossStage(
                { $setWindowFields: { partitionBy: '$tenant', output: { tenant: { $sum: 1 } } } },
                { $match: { tenant: 't1' } }
            ) ).toBeNull();
            expect( proveMatchPushdownAcrossStage(
                { $setWindowFields: { partitionBy: '$tenant', output: { n: { $sum: { $rand: {} } } } } },
                { $match: { tenant: 't1' } }
            ) ).toBeNull();
        });

        it( 'covers logical recursion and rejection branches for $replaceRoot/$replaceWith pushdown', () =>
        {
            const rr = { $replaceRoot: { newRoot: '$user' } };
            expect( proveMatchPushdownAcrossStage( rr, { $match: { $or: [ { role: 'admin' }, { active: true } ] } } ) ).toEqual({
                matchStage: { $match: { $or: [ { 'user.role': 'admin' }, { 'user.active': true } ] } }
            });

            expect( proveMatchPushdownAcrossStage( rr, { $match: { $or: [] } } ) ).toBeNull();
            expect( proveMatchPushdownAcrossStage( rr, { $match: { $or: [ 'bad' as any ] } } ) ).toBeNull();
            expect( proveMatchPushdownAcrossStage( rr, { $match: { $or: [ { $expr: true } ] } } ) ).toBeNull();
            expect( proveMatchPushdownAcrossStage( rr, { $match: { $expr: true } } ) ).toBeNull();
            expect( proveMatchPushdownAcrossStage( rr, { $match: { role: 'admin' } }, { strictFieldOrder: false, strictErrors: true } ) ).toBeNull();
            expect( proveMatchPushdownAcrossStage( { $replaceRoot: { newRoot: { a: '$x' } } }, { $match: { a: 1 } } ) ).toBeNull();
            expect( proveMatchPushdownAcrossStage( { $replaceRoot: { newRoot: { $rand: {} } } }, { $match: { a: 1 } } ) ).toBeNull();
        });
    });

    describe( 'toAbstractQuery upgrades, hashAbstractQuery, and report APIs', () =>
    {
        it( 'handles cycles, Map/Set, options, and deterministic hashing', () =>
        {
            const cyclic: any = { a: 1 };
            cyclic.self = cyclic;
            expect( toAbstractQuery( cyclic ) ).toBe( '{"a":<number>,"self":<circular>}' );
            expect( formatAbstractQuery( cyclic ) ).toContain( '<circular>' );

            const cyclicArr: any[] = [];
            cyclicArr.push( cyclicArr );
            expect( toAbstractQuery( cyclicArr ) ).toBe( '[<circular>]' );

            expect( toAbstractQuery({ m: new Map([ [ 'a', 1 ] ]), s: new Set([ 1 ]) }) ).toBe( '{"m":<unknown>,"s":<unknown>}' );

            const lookupPipeline = [
                { $lookup: { from: 'orders', localField: '_id', foreignField: 'userId', as: 'orders' } },
                { $unionWith: { coll: 'archive', pipeline: [] } }
            ];
            expect( toAbstractQuery( lookupPipeline, { preserveCollectionNames: true } ) ).toContain( '"from":"orders"' );
            expect( toAbstractQuery( lookupPipeline, { preserveCollectionNames: true } ) ).toContain( '"coll":"archive"' );

            expect( toAbstractQuery( { r: /abc/i }, { preserveRegexFlags: true } ) ).toBe( '{"r":<RegExp:i>}' );
            expect( toAbstractQuery( { r: /abc/ }, { preserveRegexFlags: true } ) ).toBe( '{"r":<RegExp>}' );
            expect( toAbstractQuery( { r: { _bsontype: 'BSONRegExp', pattern: 'abc', options: 'im' } }, { preserveRegexFlags: true } ) ).toBe( '{"r":<RegExp:im>}' );

            expect( toAbstractQuery( { x: { $in: [] } }, { bucketInCardinality: true } ) ).toBe( '{"x":{"$in":[](0)}}' );
            expect( toAbstractQuery( { x: { $in: [ 1 ] } }, { bucketInCardinality: true } ) ).toBe( '{"x":{"$in":[<number>](1)}}' );
            expect( toAbstractQuery( { x: { $in: [ 1, 2 ] } }, { bucketInCardinality: true } ) ).toBe( '{"x":{"$in":[<number>](n)}}' );

            const h1 = hashAbstractQuery({ status: 'active' });
            const h2 = hashAbstractQuery({ status: 'pending' });
            expect( h1 ).toMatch( /^[0-9a-f]{16}$/ );
            expect( h1 ).toBe( h2 );
            expect( hashAbstractQuery( toAbstractQuery({ status: 'active' }) ) ).toBe( h1 );
        });

        it( 'returns accurate diagnostics from optimizePipelineWithReport and optimizeFilterWithReport', () =>
        {
            const pReport = optimizePipelineWithReport([
                { $match: { a: 1 } },
                { $match: { b: 2 } }
            ]);
            expect( pReport.changed ).toBe( true );
            expect( pReport.passesApplied ).toContain( 'adjacent-match-merging' );
            expect( pReport.trace.length ).toBeGreaterThan( 0 );
            expect( pReport.hitBudgetLimit ).toBe( false );
            expect( pReport.pipeline ).toEqual([ { $match: { a: 1, b: 2 } } ]);

            expect( optimizePipelineWithReport( 'invalid' as any ) ).toEqual({
                pipeline: 'invalid',
                changed: false,
                sweeps: 0,
                passesApplied: [],
                trace: [],
                hitBudgetLimit: false
            });

            const fReport = optimizeFilterWithReport({ a: { $eq: 1 } });
            expect( fReport.changed ).toBe( true );
            expect( fReport.rulesApplied ).toContain( 'simplify-equality' );
            expect( fReport.hitBudgetLimit ).toBe( false );
            expect( fReport.filter ).toEqual({ a: 1 });

            expect( optimizeFilterWithReport( 'invalid' as any ) ).toEqual({
                filter: 'invalid',
                changed: false,
                sweeps: 0,
                rulesApplied: [],
                hitBudgetLimit: false
            });
        });
    });
});
