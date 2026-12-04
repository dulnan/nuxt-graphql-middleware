import { defineEventHandler } from 'h3'

/**
 * A GraphQL endpoint that is part of the app, used for the localEndpoint query.
 */
export default defineEventHandler(() => {
  return { data: { foobar: 'From the app itself' } }
})
