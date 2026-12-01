import { GENERATIONS } from "@/constants/generations";
import { artworkUrl } from "@/lib/artwork";
import { formatPokemonDisplayName } from "@/lib/pokemon-display-name";
import {
  MAX_POKEMON,
  allIndexedPokemon,
  getIndexedId,
  getIndexedPokemon,
  type IndexedPokemon,
} from "@/lib/pokemon-data";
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

interface ApiPokemonSpeciesResponse {
  varieties?: {
    is_default: boolean;
    pokemon: ApiNamedResource;
  }[];
  evolution_chain?: ApiNamedResource;
}

interface ApiEvolutionNode {
  species: { name: string; url?: string };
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

// Tarjeta de un Pokémon del índice local (src/lib/pokemon-data.ts)
function indexedSummary({ id, name, image, types, total }: IndexedPokemon): PokemonSummary {
  return { id, name, image, types, total };
}

// Tarjetas de una lista de ids, en ese orden; las que no están en el índice,
// con su artwork y los tipos dados
function summariesFromIndex(ids: number[], fallbackTypes: string[] = []): PokemonSummary[] {
  return ids.map((id) => {
    const indexed = getIndexedPokemon(id);
    return indexed
      ? indexedSummary(indexed)
      : { id, name: `pokemon-${id}`, image: artworkUrl(id), types: fallbackTypes };
  });
}

// 1. Paginated Pokémon list for home grid (del índice local: sin subrequests)
export async function getPaginatedPokemonList(
  page: number = 1,
  pageSize: number = 24,
) {
  const offset = (page - 1) * pageSize;
  const ids = Array.from(
    { length: Math.min(pageSize, Math.max(0, MAX_POKEMON - offset)) },
    (_, i) => offset + i + 1,
  );

  return {
    pokemon: summariesFromIndex(ids),
    totalCount: MAX_POKEMON,
    totalPages: Math.ceil(MAX_POKEMON / pageSize),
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

// El Pokémon y su especie, con el mínimo de peticiones: 2 casi siempre (las
// dos a la vez) y 4 si el nombre no es el de ninguna forma ("deoxys")
async function loadPokemonAndSpecies(nameOrId: string): Promise<{
  data: ApiPokemonResponse;
  species: ApiPokemonSpeciesResponse | null;
  speciesIdentifier: string;
}> {
  const queryName = nameOrId.toLowerCase().trim();
  // Una especie del índice va directa a su forma por defecto ("deoxys-normal")
  const effectiveLookup =
    getIndexedPokemon(getIndexedId(queryName) ?? 0)?.pokemonName ||
    DEFAULT_FORM_FALLBACKS[queryName] ||
    queryName;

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
      // Si es la especie adivinada, ya está pedida
      const speciesFallback =
        (queryName === guessedSpecies && (await speciesGuess)) ||
        (await pokeFetch<ApiPokemonSpeciesResponse>(
          `pokemon-species/${encodeURIComponent(queryName)}`,
        ));
      const defaultVariety =
        speciesFallback.varieties?.find((v) => v.is_default) ||
        speciesFallback.varieties?.[0];

      if (defaultVariety) {
        data = await pokeFetch<ApiPokemonResponse>(
          `pokemon/${encodeURIComponent(defaultVariety.pokemon.name)}`,
        );
      } else {
        throw error;
      }
    } catch {
      throw error;
    }
  }

  const speciesIdentifier =
    data.species?.name || getCleanSpeciesSlug(data.name);

  let species: ApiPokemonSpeciesResponse | null = null;
  try {
    species =
      (speciesIdentifier === guessedSpecies && (await speciesGuess)) ||
      (await pokeFetch<ApiPokemonSpeciesResponse>(
        `pokemon-species/${encodeURIComponent(speciesIdentifier)}`,
      ));
  } catch (err) {
    console.error("Error fetching species:", err);
  }

  return { data, species, speciesIdentifier };
}

function detailBase(data: ApiPokemonResponse, speciesIdentifier: string) {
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
  };
}

// Lo que pinta el comparador (DESIGN.md §4.6): el Pokémon y los nombres de sus
// formas, sin habilidades ni los datos de cada forma (2 peticiones por lado)
export interface ComparePokemon extends Omit<PokemonDetail, "abilities" | "varieties"> {
  varieties: Pick<PokemonVariety, "name" | "label" | "isDefault">[];
}

export async function getComparePokemon(nameOrId: string): Promise<ComparePokemon> {
  const { data, species, speciesIdentifier } = await loadPokemonAndSpecies(nameOrId);
  const varieties =
    species?.varieties && species.varieties.length > 1
      ? species.varieties.map((v) => ({
          name: v.pokemon.name,
          label: formatVarietyLabel(v.pokemon.name, speciesIdentifier),
          isDefault: v.is_default,
        }))
      : [];
  return { ...detailBase(data, speciesIdentifier), varieties };
}

// Ficha completa: el Pokémon, su especie, sus habilidades (cada una una vez) y
// los datos de cada forma (la que ya se tiene no se vuelve a pedir). Pikachu,
// el peor caso con 16 formas, son unas 21 peticiones
export async function getPokemonDetail(
  nameOrId: string,
): Promise<PokemonDetail> {
  return buildPokemonDetail(await loadPokemonAndSpecies(nameOrId));
}

// Ficha y cadena evolutiva con una sola petición de la especie, que tiene la
// URL de la cadena: unas 4 + 1 por habilidad + 1 por forma
export async function getPokemonPageData(nameOrId: string): Promise<{
  pokemon: PokemonDetail;
  evolutionChain: EvolutionStage | null;
}> {
  const loaded = await loadPokemonAndSpecies(nameOrId);
  const chainUrl = loaded.species?.evolution_chain?.url;
  const [pokemon, evolutionChain] = await Promise.all([
    buildPokemonDetail(loaded),
    chainUrl ? buildEvolutionChain(chainUrl) : null,
  ]);
  return { pokemon, evolutionChain };
}

async function buildPokemonDetail({
  data,
  species,
  speciesIdentifier,
}: Awaited<ReturnType<typeof loadPokemonAndSpecies>>): Promise<PokemonDetail> {

  const loadAbilities = abilityLoader();
  const abilities = loadAbilities(data.abilities);

  let varieties: PokemonVariety[] = [];
  try {
    if (species?.varieties && species.varieties.length > 1) {
      varieties = await Promise.all(
        species.varieties.map(
          async (v: {
            is_default: boolean;
            pokemon: { name: string; url: string };
          }) => {
            const vData =
              v.pokemon.name === data.name
                ? data
                : await pokeFetch<ApiPokemonResponse>(
                    `pokemon/${encodeURIComponent(v.pokemon.name)}`,
                  );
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
    ...detailBase(data, speciesIdentifier),
    abilities: await abilities,
    varieties,
  };
}

// 3. Recursive evolution tree with English special condition texts
// La cadena: 1 petición; cada etapa sale del índice local
async function buildEvolutionChain(
  chainUrl: string,
): Promise<EvolutionStage | null> {
  try {
    const evoData = await pokeFetch<ApiEvolutionChainResponse>(chainUrl);

    const formatNode = async (
      node: ApiEvolutionNode,
    ): Promise<EvolutionStage> => {
      const speciesName = node.species.name.toLowerCase();
      const lookupName = DEFAULT_FORM_FALLBACKS[speciesName] || speciesName;

      // Las etapas siguientes se piden a la vez que esta, no nivel a nivel
      const evolvesToPromise = Promise.all(
        node.evolves_to.map((child) => formatNode(child)),
      );

      // La forma por defecto de la especie sale del índice local, sin petición;
      // solo una especie que no esté en él se pide a PokéAPI
      const indexed = getIndexedPokemon(
        node.species.url ? idFromResourceUrl(node.species.url) : (getIndexedId(speciesName) ?? 0),
      );
      let pData: Pick<ApiPokemonResponse, "id" | "name" | "sprites" | "types"> | null =
        indexed && indexed.name === speciesName
          ? {
              id: indexed.id,
              name: indexed.pokemonName,
              sprites: { front_default: indexed.image, front_shiny: null },
              types: indexed.types.map((name, i) => ({ slot: i + 1, type: { name, url: "" } })),
            }
          : null;
      if (!pData) try {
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
  return allIndexedPokemon().map(({ id, name }) => ({ id, name }));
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

  const results = summariesFromIndex(slice.map((item) => item.id)).map(
    (summary, i) => ({ ...summary, name: slice[i].name || summary.name }),
  );

  return {
    results,
    hasMore: offset + limit < matches.length,
  };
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
      // Una especie del índice va directa a su forma por defecto ("deoxys-normal"):
      // 2 peticiones por miembro, no 4
      `pokemon/${encodeURIComponent(
        getIndexedPokemon(getIndexedId(query) ?? 0)?.pokemonName ??
          DEFAULT_FORM_FALLBACKS[query] ??
          query,
      )}`,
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
  // Del índice local: sin peticiones
  const summary = (id: number): AdjacentPokemon | null => {
    const indexed = getIndexedPokemon(id);
    return indexed
      ? { id, name: indexed.name, image: indexed.image, types: indexed.types }
      : null;
  };

  return {
    prev: currentId > 1 ? summary(currentId - 1) : null,
    next: currentId < MAX_POKEMON ? summary(currentId + 1) : null,
  };
}

// 10. Ids that match the filters (Types + Generation), sorted. Del índice
// local: los tipos de la forma por defecto, los mismos que lista /type/ de
// PokéAPI para los ids hasta 1025
export async function getFilteredPokemonIds({
  types = [],
  genId = null,
}: {
  types?: string[];
  genId?: number | null;
}): Promise<number[]> {
  const wanted = types.map((t) => t.toLowerCase());
  const genConfig = genId ? GENERATIONS.find((g) => g.id === genId) : null;
  if (wanted.length === 0 && !genConfig) return [];

  return allIndexedPokemon()
    .filter(
      (p) =>
        wanted.every((t) => p.types.includes(t)) &&
        (!genConfig || (p.id >= genConfig.startId && p.id <= genConfig.endId)),
    )
    .map((p) => p.id);
}

// 10b. Summaries for a list of ids, in that order. Las que no están en el
// índice conservan su artwork y toman los tipos dados
export async function getPokemonSummariesByIds(
  ids: number[],
  fallbackTypes: string[] = [],
): Promise<PokemonSummary[]> {
  return summariesFromIndex(ids, fallbackTypes);
}

// 12. Canonical Pokémon name formatting (en su propio módulo, que importan
// los componentes del navegador sin arrastrar el índice local)
export { formatPokemonDisplayName };
