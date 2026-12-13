import { expect, it } from 'vitest'
import { providerModelRange } from '../useProviderModelVirtualList'

it('keeps keyboard neighbors mounted without rendering a long catalog', () => {
  const range = { startIndex: 500, endIndex: 502, overscan: 1, count: 1000 }
  const visible = [499, 500, 501, 502, 503]
  expect(providerModelRange(range)).toEqual(visible)
  expect(providerModelRange(range, 12)).toEqual([11, 12, 13, ...visible])
  expect(providerModelRange(range, 0)).toEqual([0, 1, ...visible])
  expect(providerModelRange(range, 999)).toEqual([...visible, 998, 999])
  expect(providerModelRange(range, 499)).toEqual([498, ...visible])
})
