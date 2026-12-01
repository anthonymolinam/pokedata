import {
  getFilteredPokemonIds,
  getPokemonSummariesByIds,
  searchPokemonGlobal,
  searchPokemonMatches,
  type PokemonSummary,
} from "@/lib/pokeapi";
import { decodeFavoritesCookie } from "@/lib/favorites";
import { GENERATIONS } from "@/constants/generations";

const TOTAL_POKEMON = 1025;

// Tarjetas por página de la portada, en el HTML estático y en /api/home
export const HOME_PAGE_SIZE = 24;

// Lo que pide la portada: tipos (?types=), región (?gen=), búsqueda (?q=) y
// solo favoritos (?fav=1, DESIGN.md §4.10)
export interface Query {
  types: string[];
  genId: number | null;
  q: string;
  // ?fav=1 en la URL: «mis favoritos», los de quien abre la página
  fav: boolean;
  // Los favoritos que manda el navegador, solo con ?fav=1; null sin él
  favorites: number[] | null;
}

// Filtros de región o tipos (los favoritos van aparte)
export const hasFilters = ({ types, genId }: Query) =>
  types.length > 0 || genId !== null;

// Las funciones de datos, inyectables para las pruebas
export interface HomeQueryDeps {
  searchPokemonMatches: (q: string) => Promise<{ id: number; name: string }[]>;
  getFilteredPokemonIds: (filters: {
    types: string[];
    genId: number | null;
  }) => Promise<number[]>;
}

const defaultDeps: HomeQueryDeps = { searchPokemonMatches, getFilteredPokemonIds };

// Los favoritos de la consulta, o null si no se filtra por ellos
const favoriteSet = ({ favorites }: Query) =>
  favorites === null ? null : new Set(favorites);

// Búsqueda por nombre o número, dentro de los filtros y los favoritos activos
export async function getSearchMatches(query: Query, deps = defaultDeps) {
  let matches = await deps.searchPokemonMatches(query.q);
  const favs = favoriteSet(query);
  if (favs) matches = matches.filter((m) => favs.has(m.id));
  if (!hasFilters(query) || matches.length === 0) return matches;
  const allowed = new Set(await deps.getFilteredPokemonIds(query));
  return matches.filter((m) => allowed.has(m.id));
}

// Los números que cumplen la región, los tipos y los favoritos, en orden, sin
// búsqueda. null cuando no hay ningún filtro: son los 1025.
export async function getFilteredIds(
  query: Query,
  deps = defaultDeps,
): Promise<number[] | null> {
  const favs = favoriteSet(query);
  if (!hasFilters(query)) return query.favorites ? [...query.favorites] : null;
  // Sin favoritos guardados la intersección es vacía: no hace falta pedir nada
  if (favs?.size === 0) return [];
  const ids = await deps.getFilteredPokemonIds(query);
  return favs ? ids.filter((id) => favs.has(id)) : ids;
}

// Recuento de la portada: sin filtros ni búsqueda son todos; si no, los que
// cumplen
export async function countResults(query: Query, deps = defaultDeps) {
  if (query.q) return (await getSearchMatches(query, deps)).length;
  return (await getFilteredIds(query, deps))?.length ?? TOTAL_POKEMON;
}

// La página de la rejilla cuando hay búsqueda o algún filtro (favoritos
// incluidos); null sin ninguno, para que la portada pida la lista paginada
export async function getFilteredPage(
  query: Query,
  page: number,
  pageSize: number,
): Promise<{ pokemon: PokemonSummary[]; totalPages: number } | null> {
  if (query.q) {
    const matches = await getSearchMatches(query);
    const totalPages = Math.max(1, Math.ceil(matches.length / pageSize));
    const validPage = Math.min(Math.max(1, page), totalPages);
    const { results } = await searchPokemonGlobal(
      matches,
      (validPage - 1) * pageSize,
      pageSize,
    );
    return { pokemon: results, totalPages };
  }
  const ids = await getFilteredIds(query);
  if (ids === null) return null;
  const totalPages = Math.max(1, Math.ceil(ids.length / pageSize));
  const validPage = Math.min(Math.max(1, page), totalPages);
  const pageIds = ids.slice((validPage - 1) * pageSize, validPage * pageSize);
  return {
    pokemon: await getPokemonSummariesByIds(pageIds, query.types),
    totalPages,
  };
}

// La portada es estática (DESIGN.md §4.10): con búsqueda, filtros, favoritos o
// página, la rejilla y el recuento los pide el navegador a
// GET /api/home?types=&gen=&q=&page=&fav=<mapa de bits>. ?fav= es la lista de
// favoritos de localStorage, no el ?fav=1 de la barra. null si llega pero no
// es válida: la ruta no adivina y responde con un error.
export function parseHomeApiQuery(params: URLSearchParams): Query | null {
  const rawFav = params.get("fav");
  const favorites = rawFav === null ? null : decodeFavoritesCookie(rawFav);
  if (rawFav !== null && favorites === null) return null;
  const gen = Number(params.get("gen"));
  return {
    types: (params.get("types") ?? "").split(",").filter(Boolean),
    genId: GENERATIONS.some((g) => g.id === gen) ? gen : null,
    q: params.get("q")?.trim() ?? "",
    fav: favorites !== null,
    favorites,
  };
}
