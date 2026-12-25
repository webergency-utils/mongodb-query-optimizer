import { describe, expect, it } from 'vitest';
import { RedundantSortEliminationPass } from '../src/passes/redundant-sort-elimination';
import 
{ 
    isAdjacentSort, 
    isDeadSortBeforeBucket,
    isDeadSortBeforeCount, 
    isDeadSortBeforeGroup, 
    isDeadSortBeforeSample,
    isDeadSortBeforeSortByCount, 
    isEmptySort, 
    isOrderAgnosticBucket,
    isOrderAgnosticGroup, 
    proveRedundantDownstreamSortInPipeline,
    proveRedundantSortElimination,
    proveRedundantSortEliminationInPipeline,
    proveSortKeyPruningByUpstreamEquality
} 
from '../src/passes/sort-proofs';
import { optimizePipeline } from './helpers/pre-gate-optimizer.js';
import { runMockPipeline } from './helpers/mock-engine';

describe( 'sort-proofs unit and branch analysis', () =>
{
    it( 'evaluates isOrderAgnosticGroup across exhaustive branches', () =>
    {
        expect( isOrderAgnosticGroup( null )).toBe( false );
        expect( isOrderAgnosticGroup( Object.create( null ) )).toBe( false );
        const nullProtoGroup = Object.create( null );
        nullProtoGroup.$group = { _id: '$dept' };
        expect( isOrderAgnosticGroup( nullProtoGroup )).toBe( true );
        expect( isOrderAgnosticGroup( [ 1, 2 ] )).toBe( false );
        expect( isOrderAgnosticGroup( { $match: { a: 1 } } )).toBe( false );
        expect( isOrderAgnosticGroup( { $group: 'not-an-object' } )).toBe( false );
        expect( isOrderAgnosticGroup( { $group: { _id: '$dept', total: 'invalid' } } )).toBe( false );
        expect( isOrderAgnosticGroup( { $group: { _id: '$dept', total: { $sum: 1, $avg: 2 } } } )).toBe( false );
        expect( isOrderAgnosticGroup( { $group: { _id: '$dept', total: { $unknown: 1 } } } )).toBe( false );
        expect( isOrderAgnosticGroup( { $group: { _id: '$dept', firstVal: { $first: '$val' } } } )).toBe( false );
        expect( isOrderAgnosticGroup( { $group: { _id: '$dept', lastVal: { $last: '$val' } } } )).toBe( false );
        expect( isOrderAgnosticGroup( { $group: { _id: '$dept', pushed: { $push: '$val' } } } )).toBe( false );

        // Valid order-agnostic groups
        expect( isOrderAgnosticGroup( { $group: { _id: '$dept' } } )).toBe( true );
        expect( isOrderAgnosticGroup( { $group: { _id: '$dept', total: { $sum: '$amt' }, avg: { $avg: '$amt' } } } )).toBe( true );
        expect( isOrderAgnosticGroup( { $group: { _id: '$dept', min: { $min: '$amt' }, max: { $max: '$amt' }, cnt: { $count: {} } } } )).toBe( true );
        expect( isOrderAgnosticGroup( { $group: { _id: '$dept', std1: { $stdDevPop: '$amt' }, std2: { $stdDevSamp: '$amt' } } } )).toBe( true );
    });

    it( 'evaluates isOrderAgnosticBucket and isDeadSortBeforeBucket across exhaustive branches', () =>
    {
        expect( isOrderAgnosticBucket( null )).toBe( false );
        expect( isOrderAgnosticBucket({ $match: { a: 1 } })).toBe( false );
        expect( isOrderAgnosticBucket({ $bucket: 'invalid' })).toBe( false );
        expect( isOrderAgnosticBucket({ $bucket: { boundaries: [ 0, 10 ] } })).toBe( false );
        expect( isOrderAgnosticBucket({ $bucket: { groupBy: '$a', boundaries: [ 0, 10 ] } })).toBe( true );
        expect( isOrderAgnosticBucket({ $bucketAuto: { groupBy: '$a', buckets: 5 } })).toBe( true );
        expect( isOrderAgnosticBucket({ $bucket: { groupBy: '$a', output: 'invalid' } })).toBe( false );
        expect( isOrderAgnosticBucket({ $bucket: { groupBy: '$a', output: { c: 'invalid' } } })).toBe( false );
        expect( isOrderAgnosticBucket({ $bucket: { groupBy: '$a', output: { c: { $sum: 1, $avg: 2 } } } })).toBe( false );
        expect( isOrderAgnosticBucket({ $bucket: { groupBy: '$a', output: { c: { $push: '$x' } } } })).toBe( false );
        expect( isOrderAgnosticBucket({ $bucket: { groupBy: '$a', output: { c: { $sum: 1 }, m: { $max: '$x' } } } })).toBe( true );

        expect( isDeadSortBeforeBucket( null, { $bucket: { groupBy: '$a' } } )).toBe( false );
        expect( isDeadSortBeforeBucket({ $sort: { a: 1 } }, { $bucket: { groupBy: '$a', output: { p: { $push: '$x' } } } })).toBe( false );
        expect( isDeadSortBeforeBucket({ $sort: { a: 1 } }, { $bucket: { groupBy: '$a' } })).toBe( true );
    });

    it( 'evaluates isEmptySort across branches', () =>
    {
        expect( isEmptySort( null )).toBe( false );
        expect( isEmptySort( { $match: {} } )).toBe( false );
        expect( isEmptySort( { $sort: 'string' } )).toBe( false );
        expect( isEmptySort( { $sort: { a: 1 } } )).toBe( false );
        expect( isEmptySort( { $sort: {} } )).toBe( true );
    });

    it( 'evaluates isAdjacentSort across branches', () =>
    {
        expect( isAdjacentSort( null, { $sort: { a: 1 } } )).toBe( false );
        expect( isAdjacentSort( { $sort: { a: 1 } }, null )).toBe( false );
        expect( isAdjacentSort( { $match: { a: 1 } }, { $sort: { a: 1 } } )).toBe( false );
        expect( isAdjacentSort( { $sort: { a: 1 } }, { $match: { a: 1 } } )).toBe( false );
        expect( isAdjacentSort( { $sort: 'invalid' }, { $sort: { a: 1 } } )).toBe( false );
        expect( isAdjacentSort( { $sort: { a: 1 } }, { $sort: 'invalid' } )).toBe( false );
        expect( isAdjacentSort( { $sort: { a: 1 } }, { $sort: { b: -1 } } )).toBe( true );
    });

    it( 'evaluates isDeadSortBeforeGroup across branches', () =>
    {
        expect( isDeadSortBeforeGroup( null, { $group: { _id: '$dept' } } )).toBe( false );
        expect( isDeadSortBeforeGroup( { $match: { a: 1 } }, { $group: { _id: '$dept' } } )).toBe( false );
        expect( isDeadSortBeforeGroup( { $sort: 'not-object' }, { $group: { _id: '$dept' } } )).toBe( false );
        expect( isDeadSortBeforeGroup( { $sort: { a: 1 } }, { $group: { _id: '$dept', p: { $push: '$a' } } } )).toBe( false );
        expect( isDeadSortBeforeGroup( { $sort: { a: 1 } }, { $group: { _id: '$dept', total: { $sum: 1 } } } )).toBe( true );
    });

    it( 'evaluates isDeadSortBeforeCount across branches', () =>
    {
        expect( isDeadSortBeforeCount( null, { $count: 'total' } )).toBe( false );
        expect( isDeadSortBeforeCount( { $sort: { a: 1 } }, null )).toBe( false );
        expect( isDeadSortBeforeCount( { $match: { a: 1 } }, { $count: 'total' } )).toBe( false );
        expect( isDeadSortBeforeCount( { $sort: 'not-object' }, { $count: 'total' } )).toBe( false );
        expect( isDeadSortBeforeCount( { $sort: { a: 1 } }, { $match: { a: 1 } } )).toBe( false );
        expect( isDeadSortBeforeCount( { $sort: { a: 1 } }, { $count: '' } )).toBe( false );
        expect( isDeadSortBeforeCount( { $sort: { a: 1 } }, { $count: 123 } )).toBe( false );
        expect( isDeadSortBeforeCount( { $sort: { a: 1 } }, { $count: 'total' } )).toBe( true );
    });

    it( 'evaluates isDeadSortBeforeSortByCount across branches', () =>
    {
        expect( isDeadSortBeforeSortByCount( null, { $sortByCount: '$dept' } )).toBe( false );
        expect( isDeadSortBeforeSortByCount( { $sort: { a: 1 } }, null )).toBe( false );
        expect( isDeadSortBeforeSortByCount( { $match: { a: 1 } }, { $sortByCount: '$dept' } )).toBe( false );
        expect( isDeadSortBeforeSortByCount( { $sort: 'not-object' }, { $sortByCount: '$dept' } )).toBe( false );
        expect( isDeadSortBeforeSortByCount( { $sort: { a: 1 } }, { $match: { a: 1 } } )).toBe( false );
        expect( isDeadSortBeforeSortByCount( { $sort: { a: 1 } }, { $sortByCount: '$dept', extra: 1 } )).toBe( false );
        expect( isDeadSortBeforeSortByCount( { $sort: { a: 1 } }, { $sortByCount: '$dept' } )).toBe( true );
    });

    it( 'evaluates proveRedundantSortElimination', () =>
    {
        expect( proveRedundantSortElimination( { $sort: { a: 1 } }, { $sort: { b: 1 } } )).toBe( true );
        expect( proveRedundantSortElimination( { $sort: { a: 1 } }, { $group: { _id: '$dept', s: { $sum: 1 } } } )).toBe( true );
        expect( proveRedundantSortElimination( { $sort: { a: 1 } }, { $bucket: { groupBy: '$dept', boundaries: [ 0, 10 ] } } )).toBe( true );
        expect( proveRedundantSortElimination( { $sort: { a: 1 } }, { $count: 'total' } )).toBe( true );
        expect( proveRedundantSortElimination( { $sort: { a: 1 } }, { $sortByCount: '$dept' } )).toBe( true );
        expect( proveRedundantSortElimination( { $sort: { a: 1 } }, { $match: { a: 1 } } )).toBe( false );
    });
});

describe( 'RedundantSortEliminationPass execution and parity', () =>
{
    const pass = new RedundantSortEliminationPass();

    it( 'eliminates empty sort stages', () =>
    {
        const pipeline =
        [
            { $match: { status: 'active' } },
            { $sort: {} },
            { $project: { _id: 1 } }
        ];

        const optimized = pass.execute( pipeline );

        expect( optimized ).toEqual(
        [
            { $match: { status: 'active' } },
            { $project: { _id: 1 } }
        ]);
    });

    it( 'eliminates adjacent sort overwrites in sequence', () =>
    {
        const pipeline =
        [
            { $sort: { a: 1 } },
            { $sort: { b: -1 } },
            { $sort: { c: 1 } }
        ];

        const optimized = pass.execute( pipeline );

        expect( optimized ).toEqual(
        [
            { $sort: { c: 1 } }
        ]);
    });

    it( 'eliminates dead sorts preceding order-agnostic groups', () =>
    {
        const pipeline =
        [
            { $sort: { createdAt: -1 } },
            { $group: { _id: '$dept', total: { $sum: '$amt' } } }
        ];

        const optimized = pass.execute( pipeline );

        expect( optimized ).toEqual(
        [
            { $group: { _id: '$dept', total: { $sum: '$amt' } } }
        ]);
    });

    it( 'preserves sort when preceding order-sensitive accumulators', () =>
    {
        const pipeline =
        [
            { $sort: { createdAt: 1 } },
            { $group: { _id: '$dept', firstItem: { $first: '$item' } } }
        ];

        const optimized = pass.execute( pipeline );

        expect( optimized ).toEqual( pipeline );
    });

    it( 'eliminates sort preceding count', () =>
    {
        const pipeline =
        [
            { $match: { active: true } },
            { $sort: { score: -1 } },
            { $count: 'numActive' }
        ];

        const optimized = pass.execute( pipeline );

        expect( optimized ).toEqual(
        [
            { $match: { active: true } },
            { $count: 'numActive' }
        ]);
    });

    it( 'eliminates sort preceding sortByCount', () =>
    {
        const pipeline =
        [
            { $sort: { name: 1 } },
            { $sortByCount: '$role' }
        ];

        const optimized = pass.execute( pipeline );

        expect( optimized ).toEqual(
        [
            { $sortByCount: '$role' }
        ]);
    });

    it( 'preserves execution parity through optimizePipeline on real dataset', () =>
    {
        const dataset =
        [
            { _id: 1, dept: 'Sales', val: 10, score: 99 },
            { _id: 2, dept: 'Sales', val: 20, score: 55 },
            { _id: 3, dept: 'Engineering', val: 30, score: 88 },
            { _id: 4, dept: 'Engineering', val: 40, score: 77 }
        ];

        const rawPipeline =
        [
            { $sort: { score: 1 } },
            { $group: { _id: '$dept', total: { $sum: '$val' } } },
            { $sort: { _id: 1 } }
        ];

        const optimizedPipeline = optimizePipeline( rawPipeline );
        const rawResult = runMockPipeline( dataset, rawPipeline );
        const optimizedResult = runMockPipeline( dataset, optimizedPipeline );

        expect( rawResult ).toEqual( optimizedResult );
        expect( optimizedPipeline ).toEqual(
        [
            { $project: { dept: 1, val: 1, _id: 0 } },
            { $group: { _id: '$dept', total: { $sum: '$val' } } },
            { $sort: { _id: 1 } }
        ]);
    });

    it( 'evaluates proveRedundantSortElimination with context', () =>
    {
        const pass = new RedundantSortEliminationPass();
        const pipeline = [
            { $sort: { a: 1 } },
            { $sort: { b: 1 } }
        ];

        expect( pass.execute( pipeline, { strictFieldOrder: true, strictErrors: true } ) ).toEqual([
            { $sort: { b: 1 } }
        ]);

        expect( proveRedundantSortElimination( { $sort: { a: 1 } }, { $sort: { b: 1 } }, { strictFieldOrder: true, strictErrors: true } ) ).toBe( true );
        expect( proveRedundantSortElimination( { $sort: 'invalid' }, { $sort: { b: 1 } }, { strictFieldOrder: false, strictErrors: true } ) ).toBe( false );
    });

    it( 'eliminates dead sorts across order-insensitive intermediate stages and stops on barriers', () =>
    {
        const pass = new RedundantSortEliminationPass();
        const pipeline = [
            { $sort: { a: 1 } },
            { $match: { status: 'active' } },
            { $addFields: { x: 1 } },
            { $project: { dept: 1, salary: 1 } },
            { $unset: 'temp' },
            { $lookup: { from: 'items', localField: 'dept', foreignField: 'dept', as: 'items' } },
            { $group: { _id: '$dept', total: { $sum: '$salary' } } }
        ];

        expect( pass.execute( pipeline )).toEqual( pipeline.slice( 1 ));

        // Preserves sort when an order-sensitive stage ($limit) sits in between
        const limitBetween = [
            { $sort: { a: 1 } },
            { $limit: 5 },
            { $sort: { b: -1 } }
        ];
        expect( pass.execute( limitBetween )).toEqual( limitBetween );

        // Preserves sort when intermediate stage is malformed, volatile, or error-prone under strictErrors
        expect( proveRedundantSortEliminationInPipeline(
            [ { $sort: { a: 1 } }, { $addFields: { r: { $rand: {} } } }, { $sort: { b: 1 } } ],
            0
        )).toBe( false );

        expect( proveRedundantSortEliminationInPipeline(
            [ { $sort: { a: 1 } }, { $addFields: { q: { $divide: [ '$a', '$b' ] } } }, { $sort: { b: 1 } } ],
            0,
            { strictFieldOrder: false, strictErrors: true }
        )).toBe( false );

        expect( proveRedundantSortEliminationInPipeline(
            [ { $sort: 'invalid' }, { $sort: { b: 1 } } ],
            0,
            { strictFieldOrder: false, strictErrors: true }
        )).toBe( false );

        // Eliminates dead sort across $unwind before order-agnostic collapsing stages ($group, $bucket, $count, $sortByCount)
        expect( proveRedundantSortEliminationInPipeline(
            [ { $sort: { a: 1 } }, { $unwind: '$items' }, { $group: { _id: '$items.cat', s: { $sum: 1 } } } ],
            0
        )).toBe( true );
        expect( proveRedundantSortEliminationInPipeline(
            [ { $sort: { a: 1 } }, { $unwind: '$items' }, { $bucket: { groupBy: '$items.price', boundaries: [ 0, 10, 20 ] } } ],
            0
        )).toBe( true );
        expect( proveRedundantSortEliminationInPipeline(
            [ { $sort: { a: 1 } }, { $unwind: '$items' }, { $count: 'total' } ],
            0
        )).toBe( true );
        expect( proveRedundantSortEliminationInPipeline(
            [ { $sort: { a: 1 } }, { $unwind: '$items' }, { $sortByCount: '$items.tag' } ],
            0
        )).toBe( true );

        // Preserves sort before $unwind when followed by another $sort (to preserve tie-breaking order)
        expect( proveRedundantSortEliminationInPipeline(
            [ { $sort: { a: 1 } }, { $unwind: '$items' }, { $sort: { 'items.price': 1 } } ],
            0
        )).toBe( false );

        // Eliminates dead sort before $sample (directly and across $unwind)
        expect( isDeadSortBeforeSample( null, { $sample: { size: 5 } } )).toBe( false );
        expect( isDeadSortBeforeSample( { $sort: { a: 1 } }, null )).toBe( false );
        expect( isDeadSortBeforeSample( { $sort: { a: 1 } }, { $sample: { size: -1 } } )).toBe( false );
        expect( isDeadSortBeforeSample( { $sort: { a: 1 } }, { $sample: { size: 5 } } )).toBe( true );
        expect( proveRedundantSortElimination( { $sort: { a: 1 } }, { $sample: { size: 5 } } )).toBe( true );
        expect( proveRedundantSortEliminationInPipeline(
            [ { $sort: { a: 1 } }, { $unwind: '$items' }, { $sample: { size: 3 } } ],
            0
        )).toBe( true );
    });

    it( 'eliminates redundant downstream sorts subsumed by an earlier sort', () =>
    {
        const pass = new RedundantSortEliminationPass();

        // Identical or prefix-subsumed downstream sort across order-preserving stages
        const pipeline = [
            { $sort: { a: 1, b: -1 } },
            { $limit: 10 },
            { $match: { status: 'active' } },
            { $project: { a: 1, b: 1, status: 1 } },
            { $sort: { a: 1 } }
        ];
        expect( pass.execute( pipeline )).toEqual( pipeline.slice( 0, 4 ));

        // Rejects when downstream sort is invalid or cannot be removed under strictErrors
        expect( proveRedundantDownstreamSortInPipeline(
            [ { $sort: { a: 1 } }, { $sort: 'invalid' } ],
            1,
            { strictFieldOrder: false, strictErrors: true }
        )).toBe( false );
        expect( proveRedundantDownstreamSortInPipeline(
            [ { $sort: { a: 1 } }, { $sort: { a: { $meta: 'textScore' } } } ],
            1
        )).toBe( false );

        // Rejects when earlier sort has fewer keys or different direction
        expect( proveRedundantDownstreamSortInPipeline(
            [ { $sort: { a: 1 } }, { $limit: 5 }, { $sort: { a: 1, b: 1 } } ],
            2
        )).toBe( false );
        expect( proveRedundantDownstreamSortInPipeline(
            [ { $sort: { a: 1, b: -1 } }, { $limit: 5 }, { $sort: { a: -1 } } ],
            2
        )).toBe( false );

        // Rejects when intermediate stage drops or modifies sort field, or is $unwind / order-destroying
        expect( proveRedundantDownstreamSortInPipeline(
            [ { $sort: { a: 1 } }, { $project: { b: 1 } }, { $sort: { a: 1 } } ],
            2
        )).toBe( false );
        expect( proveRedundantDownstreamSortInPipeline(
            [ { $sort: { a: 1 } }, { $set: { a: 2 } }, { $sort: { a: 1 } } ],
            2
        )).toBe( false );
        expect( proveRedundantDownstreamSortInPipeline(
            [ { $sort: { a: 1 } }, { $unwind: '$items' }, { $sort: { a: 1 } } ],
            2
        )).toBe( false );

        // Preserves earlier richer sort and eliminates downstream prefix sort across order-insensitive stage
        expect( pass.execute([
            { $sort: { a: 1, b: -1 } },
            { $match: { status: 'active' } },
            { $sort: { a: 1 } }
        ])).toEqual([
            { $sort: { a: 1, b: -1 } },
            { $match: { status: 'active' } }
        ]);

        expect( proveRedundantDownstreamSortInPipeline(
            [ { $sort: {} }, { $sort: { a: 1 } } ],
            1
        )).toBe( false );

        // Implicit _id inclusion in intermediate $project preserves _id sort
        expect( proveRedundantDownstreamSortInPipeline(
            [ { $sort: { _id: 1, a: 1 } }, { $project: { a: 1 } }, { $sort: { _id: 1 } } ],
            2
        )).toBe( true );

        // Dotted sort key modified by parent or sub-path assignment
        expect( proveRedundantDownstreamSortInPipeline(
            [ { $sort: { 'user.name': 1 } }, { $set: { user: { name: 'Bob' } } }, { $sort: { 'user.name': 1 } } ],
            2
        )).toBe( false );
        expect( proveRedundantDownstreamSortInPipeline(
            [ { $sort: { user: 1 } }, { $set: { 'user.name': 'Bob' } }, { $sort: { user: 1 } } ],
            2
        )).toBe( false );
        expect( proveRedundantDownstreamSortInPipeline(
            [ { $sort: { a: 1 } }, { $set: { b: 2 } }, { $sort: { a: 1 } } ],
            2
        )).toBe( true );
    });

    it('prunes equality-pinned scalar sort keys and eliminates sort after unique _id equality', () =>
    {
        const pass = new RedundantSortEliminationPass();
        const statusCtx = { strictFieldOrder: false, strictErrors: false, scalarFields: new Set([ 'status' ]) };

        // Drops pinned scalar key and keeps remaining sort key
        expect( pass.execute(
            [ { $match: { status: 'active' } }, { $sort: { status: 1, createdAt: -1 } } ],
            statusCtx
        )).toEqual([
            { $match: { status: 'active' } },
            { $sort: { createdAt: -1 } }
        ]);

        // Eliminates $sort completely when all keys are pinned scalar fields
        expect( pass.execute(
            [ { $match: { status: { $eq: 'active' } } }, { $sort: { status: 1 } } ],
            statusCtx
        )).toEqual([
            { $match: { status: { $eq: 'active' } } }
        ]);

        // Without scalarFields, non-_id equality does NOT prune $sort
        expect( pass.execute(
            [ { $match: { status: 'active' } }, { $sort: { status: 1, createdAt: -1 } } ]
        )).toEqual([
            { $match: { status: 'active' } },
            { $sort: { status: 1, createdAt: -1 } }
        ]);

        // Unique _id equality eliminates $sort (even across non-expanding stages preserving _id)
        expect( pass.execute([
            { $match: { _id: 'u1' } },
            { $addFields: { x: 1 } },
            { $sort: { x: -1 } }
        ])).toEqual([
            { $match: { _id: 'u1' } },
            { $addFields: { x: 1 } }
        ]);

        // Blocked when $unwind or _id-modifying stage breaks _id uniqueness
        expect( proveSortKeyPruningByUpstreamEquality(
            [ { $match: { _id: 'u1' } }, { $unwind: '$items' }, { $sort: { items: 1 } } ],
            2
        )).toBeNull();
        expect( proveSortKeyPruningByUpstreamEquality(
            [ { $match: { _id: 'u1' } }, { $project: { _id: '$other', x: 1 } }, { $sort: { x: 1 } } ],
            2
        )).toBeNull();

        // Guard branches: sortIndex 0, strictErrors on invalid sort, non-numeric sort, multi-key/$-key/non-eq conjuncts
        expect( proveSortKeyPruningByUpstreamEquality( [ { $sort: { a: 1 } } ], 0 )).toBeNull();
        expect( proveSortKeyPruningByUpstreamEquality(
            [ { $match: { _id: 1 } }, { $sort: 'invalid' } ],
            1,
            { strictFieldOrder: false, strictErrors: true }
        )).toBeNull();
        expect( proveSortKeyPruningByUpstreamEquality(
            [ { $match: { _id: 1 } }, { $sort: { score: { $meta: 'textScore' } } } ],
            1
        )).toBeNull();
        expect( proveSortKeyPruningByUpstreamEquality(
            [
                { $match: { $or: [ { status: 'a' }, { status: 'b' } ], count: { $gt: 1 } } },
                { $sort: { status: 1 } }
            ],
            1,
            statusCtx
        )).toBeNull();
        expect( proveSortKeyPruningByUpstreamEquality(
            [ { $match: { status: 'a', other: 1 } }, { $sort: { status: 1 } } ],
            1,
            statusCtx
        )).toEqual({ replacementStage: null });

        // Intermediate stage modifying/dropping pinned scalar field or wildcard/unknown stops backward scan
        expect( proveSortKeyPruningByUpstreamEquality(
            [ { $match: { status: 'a' } }, { $set: { status: 'b' } }, { $sort: { status: 1 } } ],
            2,
            statusCtx
        )).toBeNull();
        expect( proveSortKeyPruningByUpstreamEquality(
            [ { $match: { status: 'a' } }, { $project: { other: 1 } }, { $sort: { status: 1 } } ],
            2,
            statusCtx
        )).toBeNull();
        expect( proveSortKeyPruningByUpstreamEquality(
            [ { $match: { status: 'a' } }, { $replaceRoot: { newRoot: '$sub' } }, { $sort: { status: 1 } } ],
            2,
            statusCtx
        )).toBeNull();

        // Dotted/ancestor overlap invalidation
        const dottedCtx = { strictFieldOrder: false, strictErrors: false, scalarFields: new Set([ 'user.role' ]) };
        expect( proveSortKeyPruningByUpstreamEquality(
            [ { $match: { 'user.role': 'admin' } }, { $set: { user: {} } }, { $sort: { 'user.role': 1 } } ],
            2,
            dottedCtx
        )).toBeNull();
        expect( proveSortKeyPruningByUpstreamEquality(
            [ { $match: { 'user.role': 'admin' } }, { $set: { 'user.name': 'x' } }, { $sort: { 'user.role': 1 } } ],
            2,
            dottedCtx
        )).toEqual({ replacementStage: null });

        // Multiple sort stages after a pruned $sort still proceed cleanly
        expect( pass.execute(
            [
                { $match: { status: 'active' } },
                { $sort: { status: 1, createdAt: -1 } },
                { $limit: 5 },
                { $sort: { createdAt: -1 } }
            ],
            statusCtx
        )).toEqual([
            { $match: { status: 'active' } },
            { $sort: { createdAt: -1 } },
            { $limit: 5 }
        ]);

        // Unpinned conjunct with non-plain/multi-key condition inside match
        expect( proveSortKeyPruningByUpstreamEquality(
            [ { $match: { status: { $eq: 'a', $ne: 'b' } } }, { $sort: { status: 1 } } ],
            1,
            statusCtx
        )).toBeNull();
        expect( proveSortKeyPruningByUpstreamEquality(
            [ { $match: { $and: [ {} ] } }, { $sort: { status: 1 } } ],
            1,
            statusCtx
        )).toBeNull();
        // Direct call without context works cleanly
        expect( proveSortKeyPruningByUpstreamEquality(
            [ { $match: { _id: 99 } }, { $sort: { createdAt: -1 } } ],
            1
        )).toEqual({ replacementStage: null });
    });
});
