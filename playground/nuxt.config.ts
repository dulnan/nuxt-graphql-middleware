import { defineNuxtConfig } from 'nuxt/config'
import graphqlMiddlewareModule from './../src/module'
import type { ModuleOptions } from '../src/build/types/options'

const graphqlMiddleware: ModuleOptions = {
  graphqlEndpoint: 'http://localhost:4000',
  downloadSchema: 'dev-only',
  autoImportPatterns: [
    '~/**/*.{graphql,gql}',
    '!queryFromDisk.graphql',
    '~~/graphql/*.graphql',
  ],
  schemaPath: './../schema.graphql',
  graphqlConfigFilePath: '../graphql.config.ts',
  codegenConfig: {},
  devtools: true,
  documents: [
    `
    query usersFromConfig {
      users {
        id
      }
    }
    `,
  ],
  codegenSchemaConfig: {
    urlSchemaOptions: {
      headers: {
        authentication: 'server-token',
      },
    },
  },

  clientCache: {
    enabled: true,
  },

  enableFileUploads: true,

  experimental: {
    improvedQueryParamEncoding: true,
  },

  mcp: {
    enabled: true,
  },
}

export default defineNuxtConfig({
  modules: [
    graphqlMiddlewareModule as any,
    '@nuxt/devtools',
    '@nuxt/eslint',
    '@nuxtjs/mcp-toolkit',
    './modules/playground-module',
  ],
  graphqlMiddleware,
  ssr: true,

  // Used by test/playground/abort.test.ts: the response of a cached route is
  // also sent to other clients, so its query must not be aborted.
  routeRules: {
    '/api/graphql_middleware/query/slowQueryCached': {
      cache: { maxAge: 60 },
    },
    '/api/graphql_middleware/query/slowQuerySwr': {
      cache: { maxAge: 1, swr: true, staleMaxAge: 60 },
    },
  },

  // The root package.json declares nitro, which Nuxt would pick up, so the
  // version is set here: NITRO_MAJOR=3 builds with Nitro v3.
  _nitroMajor: process.env.NITRO_MAJOR === '3' ? 3 : 2,

  app: {
    pageTransition: { name: 'page', mode: 'out-in' },
  },

  hooks: {
    'nuxt-graphql-middleware:init': (ctx) => {
      ctx.addDocument(
        'queryFromHook',
        `
query queryFromHook {
      users {
        id
      }
    }
`,
      )
    },
  },

  imports: {
    autoImport: false,
  },

  typescript: {
    // With Nitro v3, h3 resolves to the types of h3 v2, which the module source
    // is not written for. The types are checked in the Nitro v2 build.
    typeCheck: process.env.NITRO_MAJOR === '3' ? false : 'build',
    strict: true,
  },
  nitro: {
    typescript: {
      tsConfig: {
        include: ['../../src/runtime/server/mcp'],
      },
    },
  },

  compatibilityDate: '2024-09-14',

  vite: {
    build: {
      minify: false,
    },
    server: {
      watch: {
        usePolling: true,
      },
    },
  },
})
