import POKEMON_INDEX from "@/data/pokemon-index.json";
import POKEMON_SUMMARIES from "@/data/pokemon-summaries.json";

// Los 1025 Pokémon (forma por defecto) sin pedir nada a PokéAPI: nombre y
// tipos de src/data/pokemon-index.json, suma de estadísticas y nombre de la
// forma de src/data/pokemon-summaries.json (npm run pokemon-summaries). Así
// una tarjeta no cuesta un subrequest en Cloudflare Workers (máximo 50 por
// invocación en el plan gratuito) ni parsear el JSON entero del Pokémon.

export const MAX_POKEMON = 1025;

const ARTWORK =
  "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork";

const INDEX = POKEMON_INDEX as string[][];
const FORMS: Record<string, string> = POKEMON_SUMMARIES.forms;
const IMAGES: Record<string, string> = POKEMON_SUMMARIES.images;

export interface IndexedPokemon {
  id: number;
  // La especie ("deoxys"), que es el slug de la ficha
  name: string;
  // La forma por defecto en PokéAPI ("deoxys-normal"; casi siempre la especie)
  pokemonName: string;
  // El mismo artwork que da PokéAPI en sprites.other["official-artwork"]
  image: string;
  types: string[];
  total: number;
}

export function getIndexedPokemon(id: number): IndexedPokemon | null {
  const row = Number.isInteger(id) ? INDEX[id - 1] : undefined;
  if (!row) return null;
  const [name, ...types] = row;
  return {
    id,
    name,
    pokemonName: FORMS[id] ?? name,
    image: IMAGES[id] ?? `${ARTWORK}/${id}.png`,
    types,
    total: POKEMON_SUMMARIES.totals[id - 1],
  };
}

const ID_BY_NAME = new Map(INDEX.map(([name], i) => [name, i + 1]));

// Id de la especie por su nombre de PokéAPI ("great-tusk")
export function getIndexedId(speciesName: string): number | null {
  return ID_BY_NAME.get(speciesName.toLowerCase()) ?? null;
}

// Los 1025, en orden de id
export function allIndexedPokemon(): IndexedPokemon[] {
  return INDEX.map((_, i) => getIndexedPokemon(i + 1)!);
}
