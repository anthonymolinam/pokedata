import { NextResponse } from "next/server";
import { getPaginatedPokemonList } from "@/lib/pokeapi";
import {
  HOME_PAGE_SIZE,
  countResults,
  getFilteredPage,
  parseHomeApiQuery,
} from "@/lib/home-query";

// La respuesta depende solo de la URL (los favoritos van en ?fav=, no en una
// cookie), así que el navegador y la CDN pueden guardarla
const CACHE_CONTROL =
  "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800";

// Rejilla y recuento de la portada con búsqueda, filtros, favoritos o página
// (DESIGN.md §4.10): la portada es estática y los pide el navegador aquí
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const query = parseHomeApiQuery(searchParams);
  if (!query) {
    return NextResponse.json({ error: "invalid fav" }, { status: 400 });
  }
  const page = Math.max(1, Number(searchParams.get("page")) || 1);
  try {
    const [result, count] = await Promise.all([
      // Sin búsqueda ni filtros, la lista paginada de los 1025
      getFilteredPage(query, page, HOME_PAGE_SIZE).then(
        (filtered) => filtered ?? getPaginatedPokemonList(page, HOME_PAGE_SIZE),
      ),
      countResults(query),
    ]);

    return NextResponse.json(
      {
        pokemon: result.pokemon,
        totalPages: result.totalPages,
        count,
        // Para elegir el estado vacío: ninguno guardado o ninguno que coincida
        saved: query.favorites?.length ?? 0,
      },
      { headers: { "Cache-Control": CACHE_CONTROL } },
    );
  } catch {
    // PokéAPI no responde: sin caché, para reintentarlo
    return NextResponse.json({ error: "upstream" }, { status: 502 });
  }
}
