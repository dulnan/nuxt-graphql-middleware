export default defineNuxtConfig({
  modules: ['@nuxtjs/mcp-toolkit', '@nuxt/devtools'],

  // nitro is only installed to test the playgrounds with Nitro v3.
  _nitroMajor: 2,

  nitro: {
    typescript: {
      tsConfig: {
        include: ['../src/runtime/server/mcp'],
      },
    },
  },
})
