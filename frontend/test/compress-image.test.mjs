import assert from 'node:assert/strict'
import { test } from 'node:test'

import { fitImageDimensions } from '../src/stage/lib/compressImage.js'

test('standard vision budget scales by total pixel area, not a fixed long edge', () => {
  const fitted = fitImageDimensions(4000, 3000, { maxPixels: 2_621_440 })

  assert.ok(fitted.width * fitted.height <= 2_621_440)
  assert.ok(Math.abs(fitted.width / fitted.height - 4 / 3) < 0.002)
  assert.ok(fitted.width > 1280, '4:3 photos should use the available area instead of maxEdge=1280')
})

test('high-resolution 16MP budget preserves substantially more source pixels', () => {
  const standard = fitImageDimensions(6000, 4000, { maxPixels: 2_621_440 })
  const high = fitImageDimensions(6000, 4000, { maxPixels: 16_777_216 })

  assert.ok(high.width * high.height <= 16_777_216)
  assert.ok(high.width * high.height > standard.width * standard.height * 6)
})

test('pixel fitting never enlarges a small image', () => {
  assert.deepEqual(
    fitImageDimensions(640, 480, { maxPixels: 16_777_216 }),
    { width: 640, height: 480 },
  )
})
