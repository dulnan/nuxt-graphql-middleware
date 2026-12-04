import { describe, expect, test } from 'vitest'

/**
 * Runs against the built playground, see abort.test.ts.
 */
const PLAYGROUND_URL = process.env.PLAYGROUND_URL

describe.skipIf(!PLAYGROUND_URL)('The GraphQL endpoint', () => {
  test('can be a route of the app itself', async () => {
    const response = await fetch(
      PLAYGROUND_URL + '/api/graphql_middleware/query/localEndpoint',
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      data: { foobar: 'From the app itself' },
    })
  })
})
