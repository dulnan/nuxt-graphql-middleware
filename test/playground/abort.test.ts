import { randomUUID } from 'node:crypto'
import { describe, expect, test } from 'vitest'

/**
 * Tests that the request to the GraphQL server is aborted when the client
 * closes the connection, and that it's not if the response is cached.
 *
 * They run against the built playground and the Apollo server:
 *
 * npm run dev:build && npm run dev:start
 * npm run test:playground
 */
const PLAYGROUND_URL = process.env.PLAYGROUND_URL
const APOLLO_URL = process.env.APOLLO_URL || 'http://localhost:4000'

// How long the GraphQL server takes to answer, and after how long the client
// closes the connection.
const DELAY = 2000
const ABORT_AFTER = 300

type SlowQueryResponse = { data: { slowQuery: number } }

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * The number of requests the GraphQL server has seen being aborted.
 */
async function getAbortedCount(): Promise<number> {
  const response = await fetch(APOLLO_URL + '/aborted-request-count')
  const data = (await response.json()) as { count: number }
  return data.count
}

/**
 * Wait until the GraphQL server has seen the number of aborted requests.
 */
async function waitForAbortedCount(expected: number, timeout = 1500) {
  const end = Date.now() + timeout
  let count = await getAbortedCount()
  while (count < expected && Date.now() < end) {
    await wait(50)
    count = await getAbortedCount()
  }
  return count
}

/**
 * The URL of a query route. Every call uses a new key, so that it is a
 * different cache entry.
 */
function queryUrl(name: string, delay = DELAY): string {
  const variables = JSON.stringify({ delay, key: randomUUID() })
  return `${PLAYGROUND_URL}/api/graphql_middleware/query/${name}?__variables=${encodeURIComponent(variables)}`
}

/**
 * Make a request and close its connection before the response arrives.
 */
async function fetchAndAbort(url: string) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ABORT_AFTER)
  await expect(fetch(url, { signal: controller.signal })).rejects.toThrow()
  clearTimeout(timer)
}

async function fetchQuery(url: string) {
  const start = Date.now()
  const response = await fetch(url)
  const body = (await response.json()) as SlowQueryResponse
  return {
    status: response.status,
    value: body.data?.slowQuery,
    duration: Date.now() - start,
  }
}

describe.skipIf(!PLAYGROUND_URL)('Closing the connection', () => {
  test('aborts a query', async () => {
    const before = await getAbortedCount()
    await fetchAndAbort(queryUrl('slowQuery'))
    expect(await waitForAbortedCount(before + 1)).toBe(before + 1)
  })

  test('aborts the query of a page during SSR', async () => {
    const before = await getAbortedCount()
    await fetchAndAbort(
      `${PLAYGROUND_URL}/slow-query?delay=${DELAY}&key=${randomUUID()}`,
    )
    expect(await waitForAbortedCount(before + 1)).toBe(before + 1)
  })

  test('does not abort the query of a page that is rendered', async () => {
    const before = await getAbortedCount()
    const response = await fetch(
      `${PLAYGROUND_URL}/slow-query?delay=100&key=${randomUUID()}`,
    )
    expect(response.status).toBe(200)
    expect(await response.text()).toMatch(/id="slow-query-result">\d+</)
    expect(await getAbortedCount()).toBe(before)
  })

  test('does not abort a query of a cached route that other clients wait for', async () => {
    const before = await getAbortedCount()
    const url = queryUrl('slowQueryCached')

    const first = fetchAndAbort(url)
    await wait(100)
    const second = await fetchQuery(url)
    await first

    expect(second.status).toBe(200)
    expect(second.value).toBeTypeOf('number')
    expect(await getAbortedCount()).toBe(before)

    // The response was cached.
    const third = await fetchQuery(url)
    expect(third.value).toBe(second.value)
    expect(third.duration).toBeLessThan(DELAY / 2)
  })

  test('does not abort the revalidation of a route with swr', async () => {
    const before = await getAbortedCount()
    const delay = 500
    const url = queryUrl('slowQuerySwr', delay)

    const fresh = await fetchQuery(url)
    expect(fresh.status).toBe(200)

    // Once the entry is stale, it is sent right away and revalidated after the
    // response, when the connection of the request might be closed already.
    await wait(1500)
    const stale = await fetchQuery(url)
    expect(stale.value).toBe(fresh.value)
    expect(stale.duration).toBeLessThan(delay / 2)

    await wait(delay + 300)
    const revalidated = await fetchQuery(url)
    expect(revalidated.value).not.toBe(fresh.value)
    expect(revalidated.duration).toBeLessThan(delay / 2)
    expect(await getAbortedCount()).toBe(before)
  })
})
