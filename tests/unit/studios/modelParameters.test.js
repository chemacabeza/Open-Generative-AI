import { test } from 'vitest';
import assert from 'node:assert/strict';
import { buildImageSizePayload } from '../../../src/lib/cloud/catalog/imageSizing.js';
import { getSupplementalModelInputs } from '../../../src/lib/cloud/catalog/modelParameters.js';

const dimension = { type: 'int', default: 1024, minValue: 256, maxValue: 1536, step: 1 };
const model = { inputs: { width: dimension, height: dimension, seed: { type: 'int' } } };

test('the ratio picker owns width and height when it can set both', () => {
    const size = buildImageSizePayload(model, '1:1');
    const inputs = getSupplementalModelInputs(model, size);
    assert.deepEqual(inputs.map(input => input.key), ['seed']);
});

test('dimensions stay editable when the ratio cannot fit the model', () => {
    const size = buildImageSizePayload(model, '10:1');
    const inputs = getSupplementalModelInputs(model, size);
    assert.deepEqual(inputs.map(input => input.key), ['width', 'height', 'seed']);
});
