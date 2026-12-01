import { GENERATIONS } from "@/constants/generations";
import { artworkUrl } from "@/lib/artwork";
import { formatVarietyLabel } from "@/lib/pokemon-names";
import { buildSearchEntries, rankSearch } from "@/lib/fuzzy-search";
import {
  MULTILINGUAL_ALIASES,
  normalizeQuery,
} from "@/constants/pokemonAliases";

const BASE_URL = "https://pokeapi.co/api/v2";
// PokéAPI casi no cambia: una semana. Es también lo que dura en caché una
// ficha estática (la página toma el revalidate más bajo de sus fetch)
const DEFAULT_REVALIDATE = 604800; // 7 días

// --- PokéAPI Response Interfaces ---
interface ApiNamedResource {
  name: string;
  url: string;
}

interface ApiPokemonType {
  slot: number;
  type: ApiNamedResource;
}

interface ApiPokemonStat {
  base_stat: number;
  effort: number;
  stat: ApiNamedResource;
}

interface ApiPokemonAbility {
  is_hidden: boolean;
  slot: number;
  ability: ApiNamedResource;
}

interface ApiPokemonResponse {
  id: number;
  name: string;
  height: number;
  weight: number;
  species?: ApiNamedResource;
  types: ApiPokemonType[];
  stats: ApiPokemonStat[];
  abilities: ApiPokemonAbility[];
  sprites: {
    front_default: string | null;
    front_shiny: string | null;
    other?: {
      "official-artwork"?: {
        front_default: string | null;
        front_shiny: string | null;
      };
    };
  };
}

interface ApiAbilityResponse {
  names: { name: string; language: ApiNamedResource }[];
  flavor_text_entries: {
    flavor_text: string;
    language: ApiNamedResource;
    version_group: ApiNamedResource;
  }[];
}

interface ApiListResponse {
  count: number;
  next: string | null;
  previous: string | null;
  results: ApiNamedResource[];
}

interface ApiPokemonSpeciesResponse {
  varieties?: {
    is_default: boolean;
    pokemon: ApiNamedResource;
  }[];
  evolution_chain?: ApiNamedResource;
}

interface ApiEvolutionNode {
  species: { name: string };
  evolution_details?: {
    min_level?: number;
    item?: ApiNamedResource;
    trigger?: ApiNamedResource;
    min_happiness?: number;
    time_of_day?: string;
    held_item?: ApiNamedResource;
    known_move?: ApiNamedResource;
    gender?: number;
    relative_physical_stats?: number;
    party_species?: ApiNamedResource;
    needs_overworld_rain?: boolean;
    other_condition?: string;
    // El método actual; los demás son de juegos anteriores
    is_default?: boolean;
    known_move_type?: ApiNamedResource;
    min_affection?: number;
    location?: ApiNamedResource;
    near_special_rock?: boolean;
  }[];
  evolves_to: ApiEvolutionNode[];
}

interface ApiEvolutionChainResponse {
  chain: ApiEvolutionNode;
}

interface ApiTypeResponse {
  pokemon: { pokemon: ApiNamedResource }[];
}

// --- Application Interfaces ---
export interface PokemonSummary {
  id: number;
  name: string;
  image: string;
  types: string[];
  // Suma de las estadísticas base (la pastilla «Total» de la tarjeta). Falta
  // solo cuando PokéAPI no responde y la tarjeta se arma con datos mínimos.
  total?: number;
  // Una forma (la elegida en el selector del equipo): su artwork no es el de
  // la especie, y su nombre va bajo el de la especie
  artworkId?: number;
  form?: string;
}

// Una habilidad con su nombre y el texto de los juegos en los dos idiomas
// (DESIGN.md §4.4). El texto es null si PokéAPI no tiene ninguno.
export interface PokemonAbility {
  slug: string;
  hidden: boolean;
  name: { es: string; en: string };
  text: { es: string | null; en: string | null };
}

export interface PokemonDetail extends PokemonSummary {
  // Número de la especie: id es el del Pokémon pedido, que en una forma es
  // otro (rotom-wash es el 10009, Rotom el 479)
  speciesId: number;
  height: number;
  weight: number;
  stats: { name: string; value: number }[];
  abilities: PokemonAbility[];
  shinyImage?: string | null;
  varieties?: PokemonVariety[];
}

export interface EvolutionStage {
  id: number;
  name: string;
  speciesName: string;
  image: string;
  types: string[];
  triggerDetails?: {
    minLevel?: number;
    item?: string;
    trigger: string;
    happiness?: number;
    timeOfDay?: string;
    heldItem?: string;
    knownMove?: string;
    gender?: number;
    relativeStats?: number;
    partySpecies?: string;
    needsOverworldRain?: boolean;
    otherCondition?: string;
    knownMoveType?: string;
    minAffection?: number;
    location?: string;
    // En otros juegos también sube de nivel junto a una roca especial (Leafeon
    // y Glaceon)
    nearSpecialRock?: boolean;
  };
  evolvesTo: EvolutionStage[];
}

export interface PokemonVariety {
  name: string;
  label: string;
  isDefault: boolean;
  types: string[];
  image: string;
  shinyImage: string | null;
  stats: { name: string; value: number }[];
  height: number;
  weight: number;
  abilities: PokemonAbility[];
}

export interface AdjacentPokemon {
  id: number;
  name: string;
  image: string;
  types: string[];
}

function sumBaseStats(stats: ApiPokemonStat[]): number {
  return stats.reduce((sum, s) => sum + s.base_stat, 0);
}

// Lleva el código HTTP para distinguir un Pokémon que no existe (404) de una
// PokéAPI que no responde
// (sin propiedad en el constructor: las pruebas de Node solo quitan tipos)
class PokeApiError extends Error {
  readonly status: number;

  constructor(status: number, url: string) {
    super(`PokéAPI error: ${status} at ${url}`);
    this.status = status;
  }
}

/**
 * Standardized fetch helper for PokéAPI with Next.js caching
 */
async function pokeFetch<T>(
  endpoint: string,
  revalidate = DEFAULT_REVALIDATE,
): Promise<T> {
  const url = endpoint.startsWith("http")
    ? endpoint
    : `${BASE_URL}/${endpoint}`;
  const res = await fetch(url, { next: { revalidate } });

  if (!res.ok) {
    throw new PokeApiError(res.status, url);
  }

  return res.json();
}

const cleanFlavorText = (text: string) =>
  text.replace(/­/g, "").replace(/\s+/g, " ").trim();

// Texto de la versión más reciente en ese idioma: los grupos de versiones de
// PokéAPI se numeran en orden de salida (los dos japoneses de la 1.ª
// generación van al final, pero no tienen habilidades)
function latestFlavorText(
  entries: ApiAbilityResponse["flavor_text_entries"],
  language: string,
): string | null {
  let best: { id: number; text: string } | null = null;
  for (const entry of entries) {
    if (entry.language.name !== language) continue;
    const id = idFromResourceUrl(entry.version_group.url);
    if (!best || id >= best.id) best = { id, text: entry.flavor_text };
  }
  return best ? cleanFlavorText(best.text) : null;
}

async function getAbility(slug: string): Promise<PokemonAbility> {
  const fallbackName = formatPokemonDisplayName(slug);
  try {
    const data = await pokeFetch<ApiAbilityResponse>(
      `ability/${encodeURIComponent(slug)}`,
    );
    const nameIn = (language: string) =>
      data.names.find((n) => n.language.name === language)?.name;
    const en = nameIn("en") ?? fallbackName;
    return {
      slug,
      hidden: false,
      name: { es: nameIn("es") ?? en, en },
      text: {
        es: latestFlavorText(data.flavor_text_entries, "es"),
        en: latestFlavorText(data.flavor_text_entries, "en"),
      },
    };
  } catch (err) {
    console.error("Error fetching ability:", slug, err);
    return {
      slug,
      hidden: false,
      name: { es: fallbackName, en: fallbackName },
      text: { es: null, en: null },
    };
  }
}

// Las formas comparten casi todas las habilidades: cada una se pide una vez
function abilityLoader() {
  const cache = new Map<string, Promise<PokemonAbility>>();
  return (abilities: ApiPokemonAbility[]) =>
    Promise.all(
      [...abilities]
        .sort((a, b) => a.slot - b.slot)
        .map(async ({ ability, is_hidden }) => {
          if (!cache.has(ability.name)) {
            cache.set(ability.name, getAbility(ability.name));
          }
          return { ...(await cache.get(ability.name)!), hidden: is_hidden };
        }),
    );
}

// Limpiador para devolver la especie raíz en formas por defecto
const STRIP_DEFAULT_FORM_SUFFIXES = [
  "-zero",
  "-disguised",
  "-shield",
  "-solo",
  "-red-meteor",
  "-full-belly",
  "-standard",
  "-family-of-four",
  "-two-segment",
];

export function getCleanSpeciesSlug(name: string): string {
  const lower = name.toLowerCase();
  for (const suffix of STRIP_DEFAULT_FORM_SUFFIXES) {
    if (lower.endsWith(suffix)) {
      return lower.slice(0, -suffix.length);
    }
  }
  return lower;
}

// 1. Paginated Pokémon list for home grid
export async function getPaginatedPokemonList(
  page: number = 1,
  pageSize: number = 24,
) {
  const MAX_BASE_POKEMON = 1025;
  const offset = (page - 1) * pageSize;
  const currentLimit = Math.min(
    pageSize,
    Math.max(0, MAX_BASE_POKEMON - offset),
  );

  const data = await pokeFetch<ApiListResponse>(
    `pokemon?limit=${currentLimit}&offset=${offset}`,
  );

  const details: PokemonSummary[] = await Promise.all(
    data.results.map(async (item) => {
      const pokeData = await pokeFetch<ApiPokemonResponse>(item.url);
      const canonicalName =
        pokeData.species?.name || getCleanSpeciesSlug(pokeData.name);

      return {
        id: pokeData.id,
        name: canonicalName,
        image:
          pokeData.sprites.other?.["official-artwork"]?.front_default ??
          pokeData.sprites.front_default ??
          "/placeholder.png",
        types: pokeData.types.map((t) => t.type.name),
        total: sumBaseStats(pokeData.stats),
      };
    }),
  );

  return {
    pokemon: details,
    totalCount: MAX_BASE_POKEMON,
    totalPages: Math.ceil(MAX_BASE_POKEMON / pageSize),
    currentPage: page,
  };
}

// Fallbacks para especies cuya forma base requiere un sufijo en /pokemon/
const DEFAULT_FORM_FALLBACKS: Record<string, string> = {
  maushold: "maushold-family-of-four",
  dudunsparce: "dudunsparce-two-segment",
  palafin: "palafin-zero",
  minior: "minior-red-meteor",
  mimikyu: "mimikyu-disguised",
  aegislash: "aegislash-shield",
  wishiwashi: "wishiwashi-solo",
  morpeko: "morpeko-full-belly",
  eiscue: "eiscue-ice",
  darmanitan: "darmanitan-standard",
  "darmanitan-galar": "darmanitan-galar-standard",
};

export async function getPokemonDetail(
  nameOrId: string,
): Promise<PokemonDetail> {
  const queryName = nameOrId.toLowerCase().trim();
  const effectiveLookup = DEFAULT_FORM_FALLBACKS[queryName] || queryName;

  // La especie casi siempre se llama como lo buscado: se pide a la vez que el
  // Pokémon en lugar de esperar a saberlo (PokéAPI tarda segundos sin caché)
  const guessedSpecies = getCleanSpeciesSlug(queryName);
  const speciesGuess = pokeFetch<ApiPokemonSpeciesResponse>(
    `pokemon-species/${encodeURIComponent(guessedSpecies)}`,
  ).catch(() => null);

  let data: ApiPokemonResponse;

  try {
    data = await pokeFetch<ApiPokemonResponse>(
      `pokemon/${encodeURIComponent(effectiveLookup)}`,
    );
  } catch (error) {
    try {
      const speciesFallback = await pokeFetch<ApiPokemonSpeciesResponse>(
        `pokemon-species/${encodeURIComponent(queryName)}`,
      );
      const defaultVariety =
        speciesFallback.varieties?.find((v) => v.is_default) ||
        speciesFallback.varieties?.[0];

      if (defaultVariety) {
        data = await pokeFetch<ApiPokemonResponse>(defaultVariety.pokemon.url);
      } else {
        throw error;
      }
    } catch {
      throw error;
    }
  }

  const speciesIdentifier =
    data.species?.name || getCleanSpeciesSlug(data.name);

  const loadAbilities = abilityLoader();
  const abilities = loadAbilities(data.abilities);

  let varieties: PokemonVariety[] = [];
  try {
    const speciesData =
      (speciesIdentifier === guessedSpecies && (await speciesGuess)) ||
      (await pokeFetch<ApiPokemonSpeciesResponse>(
        `pokemon-species/${encodeURIComponent(speciesIdentifier)}`,
      ));

    if (speciesData.varieties && speciesData.varieties.length > 1) {
      varieties = await Promise.all(
        speciesData.varieties.map(
          async (v: {
            is_default: boolean;
            pokemon: { name: string; url: string };
          }) => {
            const vData = await pokeFetch<ApiPokemonResponse>(v.pokemon.url);
            return {
              name: vData.name,
              label: formatVarietyLabel(vData.name, speciesIdentifier),
              isDefault: v.is_default,
              types: vData.types.map((t) => t.type.name),
              image:
                vData.sprites.other?.["official-artwork"]?.front_default ??
                vData.sprites.front_default ??
                "/placeholder.png",
              shinyImage:
                vData.sprites.other?.["official-artwork"]?.front_shiny ??
                vData.sprites.front_shiny ??
                null,
              stats: vData.stats.map((s) => ({
                name: s.stat.name,
                value: s.base_stat,
              })),
              height: vData.height / 10,
              weight: vData.weight / 10,
              abilities: await loadAbilities(vData.abilities),
            };
          },
        ),
      );
    }
  } catch (err) {
    console.error("Error fetching varieties:", err);
  }

  return {
    id: data.id,
    speciesId: data.species ? idFromResourceUrl(data.species.url) : data.id,
    name: speciesIdentifier,
    image:
      data.sprites.other?.["official-artwork"]?.front_default ??
      data.sprites.front_default ??
      "/placeholder.png",
    shinyImage:
      data.sprites.other?.["official-artwork"]?.front_shiny ??
      data.sprites.front_shiny ??
      null,
    types: data.types.map((t) => t.type.name),
    height: data.height / 10,
    weight: data.weight / 10,
    stats: data.stats.map((s) => ({
      name: s.stat.name,
      value: s.base_stat,
    })),
    abilities: await abilities,
    varieties,
  };
}

// 3. Recursive evolution tree with English special condition texts
export async function getEvolutionChain(
  pokemonNameOrId: string,
): Promise<EvolutionStage | null> {
  try {
    const speciesData = await pokeFetch<ApiPokemonSpeciesResponse>(
      `pokemon-species/${pokemonNameOrId.toLowerCase()}`,
    );

    if (!speciesData.evolution_chain?.url) return null;

    const evoData = await pokeFetch<ApiEvolutionChainResponse>(
      speciesData.evolution_chain.url,
    );

    const formatNode = async (
      node: ApiEvolutionNode,
    ): Promise<EvolutionStage> => {
      const speciesName = node.species.name.toLowerCase();
      const lookupName = DEFAULT_FORM_FALLBACKS[speciesName] || speciesName;

      // Las etapas siguientes se piden a la vez que esta, no nivel a nivel
      const evolvesToPromise = Promise.all(
        node.evolves_to.map((child) => formatNode(child)),
      );

      let pData: ApiPokemonResponse | null = null;
      try {
        pData = await pokeFetch<ApiPokemonResponse>(`pokemon/${lookupName}`);
      } catch {
        try {
          pData = await pokeFetch<ApiPokemonResponse>(`pokemon/${speciesName}`);
        } catch {
          // Fallback resiliente: obtener la variedad por defecto de la especie
          try {
            const sData = await pokeFetch<ApiPokemonSpeciesResponse>(
              `pokemon-species/${speciesName}`,
            );
            const defaultVariety =
              sData.varieties?.find((v) => v.is_default) ||
              sData.varieties?.[0];
            if (defaultVariety) {
              pData = await pokeFetch<ApiPokemonResponse>(
                defaultVariety.pokemon.url,
              );
            }
          } catch {
            pData = null;
          }
        }
      }

      let triggerDetails;
      if (node.evolution_details && node.evolution_details.length > 0) {
        // PokéAPI da un detalle por juego: manda el marcado como actual
        const d =
          node.evolution_details.find((detail) => detail.is_default) ??
          node.evolution_details[0];

        let otherCondition: string | undefined = undefined;
        const triggerName = d.trigger?.name;

        const SPECIAL_CONDITIONS: Record<string, string> = {
          annihilape: "Use Rage Fist 20 times",
          sirfetchd: "Land 3 critical hits in one battle",
          kingambit: "Defeat 3 Bisharp holding Leader's Crest",
          overqwil: "Use Barb Barrage in Strong Style 20 times",
          basculegion: "Receive 294+ recoil damage",
          palafin: "Union Circle level-up (Lv. 38+)",
          maushold: "Level 25 (in battle)",
        };

        if (SPECIAL_CONDITIONS[speciesName]) {
          otherCondition = SPECIAL_CONDITIONS[speciesName];
        } else if (d.other_condition) {
          otherCondition = d.other_condition;
        } else if (triggerName === "other") {
          otherCondition = "Special method";
        }

        triggerDetails = {
          minLevel: d.min_level ?? undefined,
          item: d.item?.name ?? undefined,
          trigger: triggerName ?? "level-up",
          happiness: d.min_happiness ?? undefined,
          timeOfDay: d.time_of_day || undefined,
          heldItem: d.held_item?.name ?? undefined,
          knownMove: d.known_move?.name ?? undefined,
          gender: d.gender ?? undefined,
          relativeStats: d.relative_physical_stats ?? undefined,
          partySpecies: d.party_species?.name ?? undefined,
          needsOverworldRain: d.needs_overworld_rain ?? undefined,
          otherCondition,
          knownMoveType: d.known_move_type?.name ?? undefined,
          minAffection: d.min_affection ?? undefined,
          location: d.location?.name ?? undefined,
          nearSpecialRock:
            node.evolution_details.some((detail) => detail.near_special_rock) ||
            undefined,
        };
      }

      const evolvesTo = await evolvesToPromise;

      return {
        id: pData?.id ?? 0,
        name: pData?.name ?? speciesName,
        speciesName: node.species.name,
        image:
          pData?.sprites.other?.["official-artwork"]?.front_default ??
          pData?.sprites.front_default ??
          "/placeholder.png",
        types: pData?.types.map((t) => t.type.name) ?? ["normal"],
        triggerDetails,
        evolvesTo,
      };
    };

    return formatNode(evoData.chain);
  } catch (error) {
    console.error("Error processing evolution chain:", error);
    return null;
  }
}

// 4. Global index for the search engine
export async function getAllPokemonIndex(): Promise<
  { id: number; name: string }[]
> {
  const data = await pokeFetch<ApiListResponse>(
    "pokemon-species?limit=1025",
    DEFAULT_REVALIDATE * 7,
  );

  return data.results.map((item) => {
    const segments = item.url.split("/").filter(Boolean);
    const id = parseInt(segments[segments.length - 1], 10);
    return { id, name: item.name };
  });
}

// 4b. Pokémon whose name (English or Spanish alias) or number matches the
// query: those that start with it, then those that contain it, and only if
// there are none, those within a typo or two (src/lib/fuzzy-search.ts)
export async function searchPokemonMatches(
  rawQuery: string,
): Promise<{ id: number; name: string }[]> {
  const cleanQuery = normalizeQuery(rawQuery);
  if (!cleanQuery) return [];

  const allPokemon = await getAllPokemonIndex();

  if (/^\d+$/.test(cleanQuery)) {
    return allPokemon.filter((poke) => poke.id === Number(cleanQuery));
  }

  const entries = buildSearchEntries(allPokemon, MULTILINGUAL_ALIASES, normalizeQuery);
  return rankSearch(cleanQuery, entries).map(({ id, name }) => ({ id, name }));
}

// 5. Global search result details with offset and limit pagination
export async function searchPokemonGlobal(
  matches: { id: number; name: string }[],
  offset: number = 0,
  limit: number = 24,
): Promise<{ results: PokemonSummary[]; hasMore: boolean }> {
  const slice = matches.slice(offset, offset + limit);

  const results = await Promise.all(
    slice.map(async (item) => {
      const lookup = DEFAULT_FORM_FALLBACKS[item.name] || item.id;
      const data = await pokeFetch<ApiPokemonResponse>(`pokemon/${lookup}`);
      const canonicalName =
        item.name || data.species?.name || getCleanSpeciesSlug(data.name);

      return {
        id: data.id,
        name: canonicalName,
        image:
          data.sprites.other?.["official-artwork"]?.front_default ??
          data.sprites.front_default ??
          "/placeholder.png",
        types: data.types.map((t) => t.type.name),
        total: sumBaseStats(data.stats),
      };
    }),
  );

  return {
    results,
    hasMore: offset + limit < matches.length,
  };
}

// 6. Summary details for a specific variant
export async function getPokemonVariantSummary(nameOrId: string): Promise<{
  id: number;
  name: string;
  image: string;
  types: string[];
} | null> {
  try {
    const data = await pokeFetch<ApiPokemonResponse>(
      `pokemon/${nameOrId.toLowerCase()}`,
    );
    return {
      id: data.id,
      name: data.name,
      image:
        data.sprites.other?.["official-artwork"]?.front_default ??
        data.sprites.front_default ??
        "/placeholder.png",
      types: data.types.map((t) => t.type.name),
    };
  } catch {
    return null;
  }
}

// 6b. Datos de un miembro del equipo (DESIGN.md §4.9), sin traducir: los nombres
// los pone /api/team en el idioma de la página
export interface TeamMemberSource {
  // El slug de /pokemon/[name]: la especie para la forma por defecto
  // ("mimikyu", no "mimikyu-disguised") y el nombre de PokéAPI para las demás
  slug: string;
  speciesId: number;
  speciesName: string;
  // Etiqueta en inglés de la forma («Alola», «Mega X»); null en la forma base
  formLabel: string | null;
  types: string[];
  stats: { name: string; value: number }[];
  artworkId: number;
  // Todas las formas de la especie, la base primero
  forms: { slug: string; label: string | null }[];
}

const idFromResourceUrl = (url: string) =>
  Number(url.split("/").filter(Boolean).pop());

// null si PokéAPI no conoce el slug; cualquier otro fallo se lanza, para no
// tomar por desconocido a un Pokémon que existe
export async function getTeamMemberSource(
  slug: string,
): Promise<TeamMemberSource | null> {
  const query = slug.toLowerCase().trim();
  const notFound = (err: unknown) =>
    err instanceof PokeApiError && err.status === 404;

  let data: ApiPokemonResponse;
  try {
    data = await pokeFetch<ApiPokemonResponse>(
      `pokemon/${encodeURIComponent(DEFAULT_FORM_FALLBACKS[query] || query)}`,
    );
  } catch (err) {
    if (!notFound(err)) throw err;
    // Especies cuya forma base no se llama como ellas ("deoxys")
    try {
      const species = await pokeFetch<ApiPokemonSpeciesResponse>(
        `pokemon-species/${encodeURIComponent(query)}`,
      );
      const variety =
        species.varieties?.find((v) => v.is_default) ?? species.varieties?.[0];
      if (!variety) return null;
      data = await pokeFetch<ApiPokemonResponse>(variety.pokemon.url);
    } catch (speciesErr) {
      if (notFound(speciesErr)) return null;
      throw speciesErr;
    }
  }

  const speciesName = data.species?.name || getCleanSpeciesSlug(data.name);
  const species = await pokeFetch<ApiPokemonSpeciesResponse>(
    data.species?.url ?? `pokemon-species/${encodeURIComponent(speciesName)}`,
  );
  const varieties = species.varieties ?? [];
  const isDefault =
    varieties.find((v) => v.pokemon.name === data.name)?.is_default ??
    data.name === speciesName;

  const forms = [...varieties]
    .sort((a, b) => Number(b.is_default) - Number(a.is_default))
    .map((v) =>
      v.is_default
        ? { slug: speciesName, label: null }
        : {
            slug: v.pokemon.name,
            label: formatVarietyLabel(v.pokemon.name, speciesName),
          },
    );

  return {
    slug: isDefault ? speciesName : data.name,
    speciesId: data.species ? idFromResourceUrl(data.species.url) : data.id,
    speciesName,
    formLabel: isDefault ? null : formatVarietyLabel(data.name, speciesName),
    types: data.types.map((t) => t.type.name),
    stats: data.stats.map((s) => ({ name: s.stat.name, value: s.base_stat })),
    artworkId: data.id,
    forms: forms.length > 0 ? forms : [{ slug: speciesName, label: null }],
  };
}

// 7. Navigation across adjacent Pokémon
export async function getAdjacentPokemon(currentId: number): Promise<{
  prev: AdjacentPokemon | null;
  next: AdjacentPokemon | null;
}> {
  const MAX_POKEMON = 1025;
  const prevId = currentId > 1 ? currentId - 1 : null;
  const nextId = currentId < MAX_POKEMON ? currentId + 1 : null;

  const fetchSummary = async (
    id: number | null,
  ): Promise<AdjacentPokemon | null> => {
    if (!id) return null;
    try {
      const data = await pokeFetch<ApiPokemonResponse>(
        `pokemon/${id}`,
        DEFAULT_REVALIDATE * 7,
      );
      return {
        id: data.id,
        name: data.species?.name || getCleanSpeciesSlug(data.name),
        image:
          data.sprites.other?.["official-artwork"]?.front_default ??
          data.sprites.front_default ??
          "/placeholder.png",
        types: data.types.map((t) => t.type.name),
      };
    } catch {
      return null;
    }
  };

  const [prev, next] = await Promise.all([
    fetchSummary(prevId),
    fetchSummary(nextId),
  ]);

  return { prev, next };
}

// 8. Paginated Pokémon list by Type
export async function getPokemonListByType(
  typeName: string,
  page: number,
  pageSize: number,
) {
  try {
    const data = await pokeFetch<ApiTypeResponse>(
      `type/${typeName.toLowerCase()}`,
      DEFAULT_REVALIDATE * 7,
    );

    const allOfThisType = data.pokemon
      .map((p: { pokemon: { name: string; url: string } }) => {
        const parts = p.pokemon.url.split("/").filter(Boolean);
        const id = parseInt(parts[parts.length - 1], 10);
        return { name: p.pokemon.name, id };
      })
      .filter((p: { id: number }) => p.id <= 1025);

    const totalCount = allOfThisType.length;
    const totalPages = Math.ceil(totalCount / pageSize);
    const offset = (page - 1) * pageSize;
    const slice = allOfThisType.slice(offset, offset + pageSize);

    const pokemon = await Promise.all(
      slice.map(async (item: { id: number; name: string }) => {
        try {
          const pData = await pokeFetch<ApiPokemonResponse>(
            `pokemon/${item.id}`,
          );
          return {
            id: pData.id,
            name: pData.species?.name || getCleanSpeciesSlug(pData.name),
            image:
              pData.sprites.other?.["official-artwork"]?.front_default ??
              pData.sprites.front_default ??
              "/placeholder.png",
            types: pData.types.map((t) => t.type.name),
            total: sumBaseStats(pData.stats),
          };
        } catch {
          return {
            id: item.id,
            name: item.name,
            image: artworkUrl(item.id),
            types: [typeName.toLowerCase()],
          };
        }
      }),
    );

    return { pokemon, totalPages, totalCount };
  } catch (error) {
    console.error("Error loading Pokémon by type:", error);
    return { pokemon: [], totalPages: 1, totalCount: 0 };
  }
}

// 9. Paginated Pokémon list by Generation
export async function getPokemonListByGen(
  genId: number,
  page: number,
  pageSize: number,
) {
  const genConfig = GENERATIONS.find((g) => g.id === genId);
  if (!genConfig) {
    return { pokemon: [], totalPages: 1, totalCount: 0 };
  }

  const genTotal = genConfig.endId - genConfig.startId + 1;
  const totalPages = Math.ceil(genTotal / pageSize);
  const validPage = Math.min(Math.max(1, page), totalPages);

  const genBaseOffset = genConfig.startId - 1;
  const pageOffset = (validPage - 1) * pageSize;
  const currentOffset = genBaseOffset + pageOffset;

  const remainingInGen = genConfig.endId - (genConfig.startId + pageOffset) + 1;
  const currentLimit = Math.min(pageSize, Math.max(0, remainingInGen));

  try {
    const data = await pokeFetch<ApiListResponse>(
      `pokemon?offset=${currentOffset}&limit=${currentLimit}`,
    );

    const pokemon: PokemonSummary[] = await Promise.all(
      data.results.map(async (item) => {
        const pokeData = await pokeFetch<ApiPokemonResponse>(item.url);
        return {
          id: pokeData.id,
          name: pokeData.species?.name || getCleanSpeciesSlug(pokeData.name),
          image:
            pokeData.sprites.other?.["official-artwork"]?.front_default ??
            pokeData.sprites.front_default ??
            "/placeholder.png",
          types: pokeData.types.map((t) => t.type.name),
          total: sumBaseStats(pokeData.stats),
        };
      }),
    );

    return { pokemon, totalPages, totalCount: genTotal };
  } catch (error) {
    console.error("Error loading Pokémon by generation:", error);
    return { pokemon: [], totalPages: 1, totalCount: 0 };
  }
}

// 10. Ids that match the filters (Types + Generation), sorted
export async function getFilteredPokemonIds({
  types = [],
  genId = null,
}: {
  types?: string[];
  genId?: number | null;
}): Promise<number[]> {
  let candidateIds: number[] = [];

  if (types.length > 0) {
    const typeLists = await Promise.all(
      types.map(async (t) => {
        try {
          const data = await pokeFetch<ApiTypeResponse>(
            `type/${t.toLowerCase()}`,
            DEFAULT_REVALIDATE * 7,
          );
          const ids = data.pokemon
            .map((p: { pokemon: { url: string } }) => {
              const parts = p.pokemon.url.split("/").filter(Boolean);
              return parseInt(parts[parts.length - 1], 10);
            })
            .filter((id: number) => id <= 1025);
          return new Set<number>(ids);
        } catch {
          return new Set<number>();
        }
      }),
    );

    const firstSet = typeLists[0];
    candidateIds = Array.from(firstSet).filter((id) =>
      typeLists.every((set) => set.has(id)),
    );
  } else if (genId) {
    const genConfig = GENERATIONS.find((g) => g.id === genId);
    if (genConfig) {
      for (let i = genConfig.startId; i <= genConfig.endId; i++) {
        candidateIds.push(i);
      }
    }
  }

  if (genId && types.length > 0) {
    const genConfig = GENERATIONS.find((g) => g.id === genId);
    if (genConfig) {
      candidateIds = candidateIds.filter(
        (id) => id >= genConfig.startId && id <= genConfig.endId,
      );
    }
  }

  candidateIds.sort((a, b) => a - b);

  return candidateIds;
}

// 10b. Summaries for a list of ids, in that order. If one fails, it keeps its
// artwork and falls back to the given types
export async function getPokemonSummariesByIds(
  ids: number[],
  fallbackTypes: string[] = [],
): Promise<PokemonSummary[]> {
  return Promise.all(
    ids.map(async (id) => {
      try {
        const pData = await pokeFetch<ApiPokemonResponse>(`pokemon/${id}`);
        return {
          id: pData.id,
          name: pData.species?.name || getCleanSpeciesSlug(pData.name),
          image:
            pData.sprites.other?.["official-artwork"]?.front_default ??
            pData.sprites.front_default ??
            "/placeholder.png",
          types: pData.types.map((t) => t.type.name),
          total: sumBaseStats(pData.stats),
        };
      } catch {
        return {
          id,
          name: `pokemon-${id}`,
          image: artworkUrl(id),
          types: fallbackTypes,
        };
      }
    }),
  );
}

// 11. Filtered query (Types + Generation) with pagination
export async function getFilteredPokemonList({
  types = [],
  genId = null,
  page = 1,
  pageSize = 24,
}: {
  types?: string[];
  genId?: number | null;
  page?: number;
  pageSize?: number;
}) {
  try {
    const candidateIds = await getFilteredPokemonIds({ types, genId });

    const totalCount = candidateIds.length;
    const totalPages = Math.ceil(totalCount / pageSize) || 1;
    const validPage = Math.min(Math.max(1, page), totalPages);
    const offset = (validPage - 1) * pageSize;
    const paginatedIds = candidateIds.slice(offset, offset + pageSize);

    const pokemon = await getPokemonSummariesByIds(paginatedIds, types);

    return { pokemon, totalPages, totalCount };
  } catch (error) {
    console.error("Error in getFilteredPokemonList:", error);
    return { pokemon: [], totalPages: 1, totalCount: 0 };
  }
}

// 12. Canonical Pokémon name formatting
const POKEMON_NAME_MAP: Record<string, string> = {
  "ho-oh": "Ho-Oh",
  "jangmo-o": "Jangmo-o",
  "hakamo-o": "Hakamo-o",
  "kommo-o": "Kommo-o",
  "porygon-z": "Porygon-Z",
  "wo-chien": "Wo-Chien",
  "chien-pao": "Chien-Pao",
  "ting-lu": "Ting-Lu",
  "chi-yu": "Chi-Yu",
  "mr-mime": "Mr. Mime",
  "mime-jr": "Mime Jr.",
  "mr-rime": "Mr. Rime",
  "type-null": "Type: Null",
  "tapu-koko": "Tapu Koko",
  "tapu-lele": "Tapu Lele",
  "tapu-bulu": "Tapu Bulu",
  "tapu-fini": "Tapu Fini",
  "great-tusk": "Great Tusk",
  "scream-tail": "Scream Tail",
  "brute-bonnet": "Brute Bonnet",
  "flutter-mane": "Flutter Mane",
  "slither-wing": "Slither Wing",
  "sandy-shocks": "Sandy Shocks",
  "iron-treads": "Iron Treads",
  "iron-bundle": "Iron Bundle",
  "iron-hands": "Iron Hands",
  "iron-jugulis": "Iron Jugulis",
  "iron-moth": "Iron Moth",
  "iron-thorns": "Iron Thorns",
  "roaring-moon": "Roaring Moon",
  "iron-valiant": "Iron Valiant",
  "walking-wake": "Walking Wake",
  "iron-leaves": "Iron Leaves",
  "gouging-fire": "Gouging Fire",
  "raging-bolt": "Raging Bolt",
  "iron-boulder": "Iron Boulder",
  "iron-crown": "Iron Crown",
};

export function formatPokemonDisplayName(name: string): string {
  if (!name) return "";
  const lower = name.toLowerCase();

  if (POKEMON_NAME_MAP[lower]) {
    return POKEMON_NAME_MAP[lower];
  }

  const REGIONAL_SUFFIXES = ["-alola", "-galar", "-hisui", "-paldea"];
  for (const suffix of REGIONAL_SUFFIXES) {
    if (lower.endsWith(suffix)) {
      const base = lower.slice(0, -suffix.length);
      const regionName = suffix.replace("-", "");
      const formattedBase =
        POKEMON_NAME_MAP[base] || formatPokemonDisplayName(base);
      const regionCap =
        regionName.charAt(0).toUpperCase() + regionName.slice(1);
      return `${formattedBase} (${regionCap})`;
    }
  }

  return name
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}
