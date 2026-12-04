<template>
  <div>
    <div>This page performs a slow query during SSR.</div>
    <div id="slow-query-result">{{ data }}</div>
  </div>
</template>

<script lang="ts" setup>
import { useAsyncGraphqlQuery, useRoute } from '#imports'

const route = useRoute()

const { data } = await useAsyncGraphqlQuery(
  'slowQuery',
  {
    delay: Number(route.query.delay) || 0,
    key: String(route.query.key || ''),
  },
  {
    transform: (v) => v.data.slowQuery,
  },
)
</script>
