import { describe, expect, test, vi } from 'vitest'
import type { RequestEvent } from 'nuxt/server'
import mutationHandler from './../../../src/runtime/server/portable/mutation'
import debugHandler from './../../../src/runtime/server/portable/debug'

vi.mock('#nuxt-graphql-middleware/documents', () => {
  return {
    documents: {
      query: {},
      mutation: {
        barfoo: 'Mutation',
      },
    },
  }
})

vi.mock('#nuxt-graphql-middleware/helpers', () => {
  return {
    getEndpoint(operation: string, operationName: string) {
      return `/nuxt-graphql-middleware/${operation}/${operationName}`
    },
  }
})

vi.mock('#nuxt-graphql-middleware/server-options', () => {
  return {
    serverOptions: {},
  }
})

const bodySizeLimit = vi.hoisted(() => {
  return { mutation: false as number | false }
})

vi.mock('nuxt/server', async (importOriginal) => {
  return {
    ...(await importOriginal<typeof import('nuxt/server')>()),
    useRuntimeConfig: () => {
      return {
        graphqlMiddleware: {
          graphqlEndpoint: 'http://localhost/graphql',
          graphqlServerTimeout: false,
          bodySizeLimit,
        },
      }
    },
  }
})

vi.mock('ofetch', () => {
  return {
    createFetch: vi.fn(),
    $fetch: {
      raw: (endpoint: string, options: any) => {
        return Promise.resolve({
          _data: {
            data: { endpoint, variables: options.body.variables },
          },
        })
      },
    },
  }
})

function createEvent(
  body: BodyInit | null,
  headers: Record<string, string> = { 'content-type': 'application/json' },
): RequestEvent {
  const url = new URL(
    'http://localhost:3000/api/graphql_middleware/mutation/barfoo',
  )
  return {
    req: new Request(url, {
      method: 'POST',
      headers,
      body,
      // @ts-expect-error Needed by Node to send a stream as the body.
      duplex: 'half',
    }),
    url,
    res: { headers: new Headers() },
    context: { params: { name: 'barfoo' } },
  } as unknown as RequestEvent
}

/**
 * Create a body without a content length, as in a chunked request.
 */
function createStream(...chunks: string[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(new TextEncoder().encode(chunk))
      }
      controller.close()
    },
  })
}

describe('The portable mutation handler', () => {
  test('passes the JSON body as the variables', async () => {
    bodySizeLimit.mutation = false
    const event = createEvent(JSON.stringify({ foo: 'bär' }))
    expect(await mutationHandler(event)).toEqual({
      data: {
        endpoint: 'http://localhost/graphql',
        variables: { foo: 'bär' },
      },
    })
  })

  test('reads a body that arrives in several chunks', async () => {
    bodySizeLimit.mutation = 100
    const event = createEvent(createStream('{"foo":', '"bar"}'))
    expect(await mutationHandler(event)).toMatchObject({
      data: { variables: { foo: 'bar' } },
    })
  })

  test('refuses other content types', async () => {
    const event = createEvent('{}', { 'content-type': 'text/plain' })
    await expect(mutationHandler(event)).rejects.toMatchObject({
      statusCode: 415,
    })
  })

  test('refuses a body with a content length above the limit', async () => {
    bodySizeLimit.mutation = 10
    const event = createEvent(JSON.stringify({ foo: 'bar' }), {
      'content-type': 'application/json',
      'content-length': '13',
    })
    await expect(mutationHandler(event)).rejects.toMatchObject({
      statusCode: 413,
    })
  })

  test('refuses a chunked body above the limit', async () => {
    bodySizeLimit.mutation = 10
    const event = createEvent(createStream('{"foo":', '"barbarbar"}'))
    await expect(mutationHandler(event)).rejects.toMatchObject({
      statusCode: 413,
    })
  })

  test('accepts a body of exactly the limit', async () => {
    bodySizeLimit.mutation = 13
    const event = createEvent(createStream('{"foo":"bar"}'))
    expect(await mutationHandler(event)).toMatchObject({
      data: { variables: { foo: 'bar' } },
    })
  })
})

describe('The portable debug handler', () => {
  test('sends the page as HTML', () => {
    const event = createEvent(null)
    expect(debugHandler(event)).toContain('nuxt-graphql-middleware debug')
    expect(event.res.headers.get('content-type')).toBe(
      'text/html; charset=utf-8',
    )
  })
})
