import { defineNuxtConfig } from 'nuxt/config'
import graphqlMiddlewareModule from './../src/module'
import type { ModuleOptions } from '../src/module'
const IS_DEV = process.env.NODE_ENV === 'development'

const graphqlMiddleware: ModuleOptions = {
  graphqlEndpoint: 'http://localhost:4000',
  downloadSchema: IS_DEV,
  codegenConfig: {},
  schemaPath: './../schema.graphql',
  codegenSchemaConfig: {
    urlSchemaOptions: {
      headers: {
        authentication: 'server-token',
      },
    },
  },
  autoImportPatterns: ['~/**/*.{gql,graphql}', '!node_modules'],

  clientCache: {
    enabled: true,
  },

  enableFileUploads: false,
}

export default defineNuxtConfig({
  modules: [graphqlMiddlewareModule as any],
  graphqlMiddleware,
  ssr: true,

  // The root package.json declares nitro, which Nuxt would pick up, so the
  // version is set here: NITRO_MAJOR=3 builds with Nitro v3.
  _nitroMajor: process.env.NITRO_MAJOR === '3' ? 3 : 2,

  extends: ['./layers/test-layer'],

  imports: {
    autoImport: false,
  },

  future: {
    compatibilityVersion: 4,
  },

  compatibilityDate: '2024-09-14',
})
