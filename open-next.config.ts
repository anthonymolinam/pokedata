import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import r2IncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/r2-incremental-cache";
import { withRegionalCache } from "@opennextjs/cloudflare/overrides/incremental-cache/regional-cache";
import memoryQueue from "@opennextjs/cloudflare/overrides/queue/memory-queue";

// Caché de OpenNext en Cloudflare (https://opennext.js.org/cloudflare/caching):
// - R2 guarda las páginas ISR (portada, fichas) y los fetch a PokéAPI
// - la caché regional (Cache API, gratis) evita leer R2 en cada visita
// - la cola en memoria regenera las páginas caducadas sin Durable Objects
// Sin tag cache: la app no usa revalidateTag ni revalidatePath
export default defineCloudflareConfig({
  incrementalCache: withRegionalCache(r2IncrementalCache, { mode: "long-lived" }),
  queue: memoryQueue,
  // Responde las páginas en caché antes de cargar el servidor de Next
  enableCacheInterception: true,
});
