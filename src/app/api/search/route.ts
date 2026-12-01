import { NextResponse } from "next/server";
import { searchPokemonGlobal, searchPokemonMatches } from "@/lib/pokeapi";

// La respuesta depende solo de la URL: el navegador y la CDN pueden guardarla
const CACHE_CONTROL =
  "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const rawQuery = searchParams.get("q") || "";
  const offset = Math.max(0, Number(searchParams.get("offset")) || 0);
  const limit = Math.min(
    50,
    Math.max(1, Number(searchParams.get("limit")) || 24),
  );

  const matches = await searchPokemonMatches(rawQuery);

  if (matches.length === 0) {
    return NextResponse.json(
      { results: [], totalMatches: 0, hasMore: false },
      { headers: { "Cache-Control": CACHE_CONTROL } },
    );
  }

  const { results, hasMore } = await searchPokemonGlobal(
    matches,
    offset,
    limit,
  );

  return NextResponse.json(
    { results, totalMatches: matches.length, hasMore },
    { headers: { "Cache-Control": CACHE_CONTROL } },
  );
}
