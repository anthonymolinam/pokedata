"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { PokemonSummary } from "@/lib/pokeapi";
import { encodeFavoritesCookie, getFavoritesSnapshot } from "@/lib/favorites";
import { useUrlSearchParams } from "@/lib/url-search-params";
import PokemonGrid from "@/components/home/PokemonGrid";
import { PokemonGridSkeleton } from "@/components/pokemon/PokemonCardSkeleton";
import { Locale } from "@/lib/locale";

// La portada es estática (DESIGN.md §4.10): su HTML es la Pokédex Nacional,
// página 1. Con búsqueda (?q=), filtros (?types=, ?gen=), favoritos (?fav=1)
// o página (?page=), la rejilla y el recuento se piden a /api/home; mientras
// llegan, las tarjetas fantasma. Con ?fav=1 la lista va en el parámetro ?fav=
// de la petición; la URL visible sigue siendo ?fav=1.

interface HomeResult {
  pokemon: PokemonSummary[];
  totalPages: number;
  count: number;
  saved: number;
}

// Una petición por consulta, compartida por el recuento y la rejilla
const requests = new Map<string, Promise<HomeResult>>();

function fetchResult(url: string): Promise<HomeResult> {
  let request = requests.get(url);
  if (!request) {
    if (requests.size > 20) requests.clear();
    request = fetch(url).then((res) => {
      if (!res.ok) throw new Error(`/api/home ${res.status}`);
      return res.json() as Promise<HomeResult>;
    });
    request.catch(() => requests.delete(url));
    requests.set(url, request);
  }
  return request;
}

const QUERY_NAMES = ["types", "gen", "q"] as const;

// La consulta de la URL actual, o active: false sin ninguna (el HTML estático
// ya es el resultado). La lista de favoritos se toma al cambiar la consulta y
// no con cada corazón: desmarcar en la vista deja la tarjeta en su sitio
// hasta la próxima navegación.
function useHomeResult() {
  const searchParams = useUrlSearchParams();
  const page = Math.max(1, Number(searchParams.get("page")) || 1);
  const fav = searchParams.get("fav") === "1";
  const values = QUERY_NAMES.map((name) => searchParams.get(name)?.trim() ?? "");
  const active = fav || page > 1 || values.some(Boolean);
  const key = QUERY_NAMES.map((name, i) => `${name}=${encodeURIComponent(values[i])}`)
    .concat(`page=${page}`)
    .join("&");
  const fullKey = `${key}&fav=${fav ? 1 : 0}`;
  const [result, setResult] = useState<{ key: string; data: HomeResult } | null>(null);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const favParam = fav ? `&fav=${encodeFavoritesCookie(getFavoritesSnapshot())}` : "";
    fetchResult(`/api/home?${key}${favParam}`)
      .then((data) => {
        if (!cancelled) setResult({ key: fullKey, data });
      })
      // Sin respuesta se quedan las tarjetas fantasma: nunca un vacío falso
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [active, key, fullKey, fav]);

  return {
    active,
    fav,
    page,
    searchParams,
    data: result?.key === fullKey ? result.data : null,
  };
}

// «151 Pokémon»; sin consulta, el recuento del HTML estático
export function HomeResultCount({ children }: { children: ReactNode }) {
  const { active, data } = useHomeResult();
  if (!active) return children;
  if (!data) return <span className="invisible">1025 Pokémon</span>;
  return <>{data.count} Pokémon</>;
}

export function HomeResultGrid({
  locale,
  children,
}: {
  locale: Locale;
  children: ReactNode;
}) {
  const { active, fav, data, page, searchParams } = useHomeResult();
  if (!active) return children;
  if (!data) return <PokemonGridSkeleton />;

  // Los enlaces llevan ?fav=1, nunca la lista
  const pageUrl = (n: number) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("page", String(n));
    return `/${locale}?${params.toString()}#pokedex`;
  };

  // «Ver todos» (§4.10): la misma portada sin ?fav=1 ni página
  const showAllParams = new URLSearchParams(searchParams.toString());
  showAllParams.delete("fav");
  showAllParams.delete("page");
  const showAll = showAllParams.toString();

  return (
    <PokemonGrid
      favoritesView={
        fav
          ? { saved: data.saved, showAllHref: `/${locale}${showAll ? `?${showAll}` : ""}` }
          : undefined
      }
      initialList={data.pokemon}
      currentPage={page}
      totalPages={data.totalPages}
      prevPageHref={page > 1 ? pageUrl(page - 1) : undefined}
      nextPageHref={page < data.totalPages ? pageUrl(page + 1) : undefined}
      locale={locale}
    />
  );
}
