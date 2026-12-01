import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/metadata";

// Vistas de una misma página que no se rastrean: la búsqueda, los filtros, la
// paginación y los favoritos de la portada y la forma de una ficha. Todas
// tienen la canónica sin parámetros. El comparador (?p1=&p2=) sí se rastrea
const VIEW_PARAMS = ["q", "page", "variant", "fav", "types", "gen"];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/api/", // Evitar que rastree endpoints internos
        ...VIEW_PARAMS.flatMap((p) => [`/*?${p}=`, `/*&${p}=`]),
      ],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
