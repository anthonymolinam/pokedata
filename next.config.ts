import type { NextConfig } from "next";
import { ROUTE_MAP } from "./src/constants/routes";

// Dominio Ãºnico de producciÃ³n (el mismo de SITE_URL en src/lib/metadata.ts)
const CANONICAL = "https://pokedata.app";

// Rutas sin idioma: todo menos /es, /en, la API, los recursos de Next y los
// archivos (lo que lleva un punto: favicon, robots.txt, sitemap.xml...)
const NO_LOCALE = "/:path((?!(?:es|en|api|_next)(?:/|$)|__)[^.]*)";

// Dominios que no son el canÃ³nico: www y *.vercel.app solo en producciÃ³n de
// Vercel (las vistas previas se quedan donde estÃ¡n). *.workers.dev y localhost
// no redirigen, para poder probar el despliegue antes de conectar el dominio
const WRONG_HOSTS = [
  "www\\.pokedata\\.app",
  ...(process.env.VERCEL_ENV === "production" ? [".+\\.vercel\\.app"] : []),
];

const nextConfig: NextConfig = {
  // El commit del despliegue en Cloudflare (Workers Builds) para el pie;
  // en Vercel el pie usa NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA
  env: {
    NEXT_PUBLIC_COMMIT_SHA: process.env.WORKERS_CI_COMMIT_SHA ?? "",
  },
  images: {
    // El artwork se sirve tal cual desde jsDelivr, sin el optimizador
    remotePatterns: [
      {
        protocol: "https",
        hostname: "cdn.jsdelivr.net",
        pathname: "/gh/PokeAPI/sprites@master/**",
      },
    ],
  },

  // Antes lo hacÃ­a src/proxy.ts en cada peticiÃ³n; como reglas fijas no se
  // ejecuta cÃ³digo (y en Cloudflare no hace falta el proxy de Node, experimental
  // en OpenNext). Todas con 301 y conservando la query
  async redirects() {
    return [
      // 1. Un solo dominio, con la misma ruta y query; sin idioma en la ruta se
      // resuelve aquÃ­ mismo para no encadenar dos saltos
      ...WRONG_HOSTS.flatMap((host) => [
        { source: "/", has: [{ type: "host" as const, value: host }], destination: `${CANONICAL}/es`, statusCode: 301 as const },
        { source: NO_LOCALE, has: [{ type: "host" as const, value: host }], destination: `${CANONICAL}/es/:path`, statusCode: 301 as const },
        { source: "/:path*", has: [{ type: "host" as const, value: host }], destination: `${CANONICAL}/:path*`, statusCode: 301 as const },
      ]),
      // 2. Sin /es o /en al inicio, a /es (el idioma por defecto)
      { source: "/", destination: "/es", statusCode: 301 },
      { source: NO_LOCALE, destination: "/es/:path", statusCode: 301 },
      // 3. La carpeta interna (/es/types) va a la ruta traducida
      // (/es/tabla-de-tipos)
      ...Object.entries(ROUTE_MAP).flatMap(([locale, slugs]) =>
        Object.entries(slugs)
          .filter(([slug, folder]) => slug !== folder)
          .map(([slug, folder]) => ({
            source: `/${locale}/${folder}`,
            destination: `/${locale}/${slug}`,
            statusCode: 301 as const,
          })),
      ),
    ];
  },

  // 4. La ruta traducida (/es/tabla-de-tipos) se sirve desde la carpeta
  // interna (/es/types)
  async rewrites() {
    return {
      beforeFiles: Object.entries(ROUTE_MAP).flatMap(([locale, slugs]) =>
        Object.entries(slugs)
          .filter(([slug, folder]) => slug !== folder)
          .map(([slug, folder]) => ({
            source: `/${locale}/${slug}`,
            destination: `/${locale}/${folder}`,
          })),
      ),
      afterFiles: [],
      fallback: [],
    };
  },
};

export default nextConfig;
