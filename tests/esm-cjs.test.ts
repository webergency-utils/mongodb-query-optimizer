import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SCRIPT = `
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const esm = await import('./dist/index.js');
const cjs = require('./dist/index.cjs');

assert.deepEqual(Object.keys(cjs).sort(), Object.keys(esm).sort());
assert.deepEqual(Object.keys(esm).sort(), [
    'formatAbstractQuery',
    'getStageInfo',
    'hashAbstractQuery',
    'optimizeFilter',
    'optimizeFilterWithReport',
    'optimizePipeline',
    'optimizePipelineWithReport',
    'toAbstractQuery'
]);

const pipeline = [{ $match: { $expr: { $eq: ['$a', 1] } } }];
const filter = { age: { $gt: 50, $lt: 30 } };
const options = { scalarFields: ['a', 'age'] };

assert.deepEqual(cjs.optimizePipeline(pipeline, options), esm.optimizePipeline(pipeline, options));
assert.deepEqual(cjs.optimizePipelineWithReport(pipeline, options), esm.optimizePipelineWithReport(pipeline, options));
assert.deepEqual(cjs.optimizeFilter(filter, options), esm.optimizeFilter(filter, options));
assert.deepEqual(cjs.optimizeFilterWithReport(filter, options), esm.optimizeFilterWithReport(filter, options));
assert.deepEqual(cjs.getStageInfo(pipeline[0]), esm.getStageInfo(pipeline[0]));
assert.deepEqual(cjs.toAbstractQuery(filter), esm.toAbstractQuery(filter));
assert.deepEqual(cjs.formatAbstractQuery(filter), esm.formatAbstractQuery(filter));
assert.deepEqual(cjs.hashAbstractQuery(filter), esm.hashAbstractQuery(filter));
`;

describe( 'ESM and CJS dual-package exports', () =>
{
    it( 'exposes identical keys and behavior across dist/index.js and dist/index.cjs', () =>
    {
        const cwd = process.cwd();

        if( !existsSync( join( cwd, 'dist', 'index.js' )) || !existsSync( join( cwd, 'dist', 'index.cjs' )))
        {
            execFileSync( 'npm', [ 'run', 'build' ], {
                cwd,
                stdio : 'pipe'
            });
        }

        execFileSync( process.execPath, [ '--input-type=module', '-e', SCRIPT ], {
            cwd,
            stdio : 'pipe'
        });

        expect( true ).toBe( true );
    });
});
