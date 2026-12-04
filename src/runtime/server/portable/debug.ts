import { defineHandler } from 'nuxt/server'
import { renderDebugPage } from '../debug'

export default defineHandler((event) => {
  // Unlike h3 v1, other servers don't send a string as HTML.
  event.res.headers.set('content-type', 'text/html; charset=utf-8')
  return renderDebugPage()
})
