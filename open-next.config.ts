import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import r2IncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/r2-incremental-cache";
import { withRegionalCache } from "@opennextjs/cloudflare/overrides/incremental-cache/regional-cache";
import memoryQueue from "@opennextjs/cloudflare/overrides/queue/memory-queue";
import type { IncrementalCache } from "@opennextjs/aws/types/overrides.js";

// Las páginas sí, los fetch no. Cada fetch a PokéAPI guardado en la caché de
// datos costaba hasta 5 subrequests (Cache API, R2 y la petición, y al
// guardarlo R2 y Cache API otra vez) en lugar de 1, y una ficha nueva pasaba
// de los 50 por invocación del plan gratuito: ahí salía "Too many
// subrequests" y, al no poder escribir, "Failed to set the regional cache".
// Los fetch solo corren al generar una página, que ya se guarda entera una
// semana, así que guardarlos aparte no ahorraba nada
function withoutFetchCache(cache: IncrementalCache): IncrementalCache {
  return {
    // El mismo nombre: con él OpenNext sabe que tiene que subir a R2 las
    // páginas generadas al compilar (populateCache)
    name: cache.name,
    get: (key, cacheType) => (cacheType === "fetch" ? Promise.resolve(null) : cache.get(key, cacheType)),
    set: (key, value, cacheType) =>
      cacheType === "fetch" ? Promise.resolve() : cache.set(key, value, cacheType),
    delete: (key) => cache.delete(key),
  };
}

// Caché de OpenNext en Cloudflare (https://opennext.js.org/cloudflare/caching):
// - R2 guarda las páginas ISR (portada, fichas)
// - la caché regional (Cache API, gratis) evita leer R2 en cada visita
// - la cola en memoria regenera las páginas caducadas sin Durable Objects
// Sin tag cache: la app no usa revalidateTag ni revalidatePath
export default defineCloudflareConfig({
  incrementalCache: withoutFetchCache(
    withRegionalCache(r2IncrementalCache, { mode: "long-lived" }),
  ),
  queue: memoryQueue,
  // Responde las páginas en caché antes de cargar el servidor de Next
  enableCacheInterception: true,
});
