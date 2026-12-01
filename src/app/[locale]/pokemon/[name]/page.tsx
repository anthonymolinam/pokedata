import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import {
  getPokemonPageData,
  getAdjacentPokemon,
  formatPokemonDisplayName,
} from "@/lib/pokeapi";
import {
  resolveCanonicalPokemonName,
  CANONICAL_TO_SPANISH,
} from "@/constants/pokemonAliases";
import PokemonDetailView from "@/components/pokemon-detail/PokemonDetailView";
import { artworkUrl, spriteUrl } from "@/lib/artwork";
import {
  allIndexedPokemon,
  getIndexedId,
  getIndexedPokemon,
} from "@/lib/pokemon-data";
import { pageMetadata } from "@/lib/metadata";
import { Locale } from "@/lib/locale";

interface PageProps {
  params: Promise<{ locale: string; name: string }>;
}

// Fichas estáticas (ISR, una semana). Las 151 primeras, las más visitadas, se
// generan al compilar: su primera visita no pide nada a PokéAPI. Las demás se
// renderizan en la primera visita. La forma elegida (?variant=) la aplica el
// navegador, así que no hace la página dinámica
export const revalidate = 604800;
const PRERENDERED = 151;
export async function generateStaticParams({
  params,
}: {
  params: { locale: string };
}) {
  return allIndexedPokemon()
    .slice(0, PRERENDERED)
    .map(({ name }) => ({
      name: (params.locale === "es" && CANONICAL_TO_SPANISH[name]) || name,
    }));
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale: rawLocale, name } = await params;
  const locale: Locale = rawLocale === "en" ? "en" : "es";
  const activePokemonName = resolveCanonicalPokemonName(name);
  const isEs = locale === "es";

  // La ficha es la de la especie de la ruta, en el slug de cada idioma
  // (colmilargo / great-tusk). La canónica nunca lleva ?variant=: una forma
  // es una vista de la misma ficha
  const speciesSlug = resolveCanonicalPokemonName(name);
  const paths = {
    es: `/es/pokemon/${encodeURIComponent(CANONICAL_TO_SPANISH[speciesSlug] || speciesSlug)}`,
    en: `/en/pokemon/${encodeURIComponent(speciesSlug)}`,
  };

  try {
    // Del índice local, sin pedir nada. Una forma o un nombre desconocido no
    // tienen ficha propia (redirige o 404)
    const pokemon = getIndexedPokemon(getIndexedId(activePokemonName) ?? 0);
    if (!pokemon) throw new Error("not a species");

    // 1. Resolver nombre visual traducido
    const canonicalLower = pokemon.name.toLowerCase();
    const localizedName =
      isEs && CANONICAL_TO_SPANISH[canonicalLower]
        ? CANONICAL_TO_SPANISH[canonicalLower]
            .split("-")
            .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
            .join(" ")
        : formatPokemonDisplayName(pokemon.name);

    // 2. Mapeo localizado de tipos para la descripción
    const TYPE_NAMES_ES: Record<string, string> = {
      normal: "Normal",
      fire: "Fuego",
      water: "Agua",
      grass: "Planta",
      electric: "Eléctrico",
      ice: "Hielo",
      fighting: "Lucha",
      poison: "Veneno",
      ground: "Tierra",
      flying: "Volador",
      psychic: "Psíquico",
      bug: "Bicho",
      rock: "Roca",
      ghost: "Fantasma",
      dragon: "Dragón",
      steel: "Acero",
      dark: "Siniestro",
      fairy: "Hada",
    };

    const typesFormatted = pokemon.types
      .map((t) =>
        (isEs ? TYPE_NAMES_ES[t.toLowerCase()] || t : t).toUpperCase(),
      )
      .join(" / ");

    const description = isEs
      ? `Datos completos de ${localizedName} (#${String(pokemon.id).padStart(4, "0")}) en PokéData: estadísticas base, tabla de debilidades de tipo ${typesFormatted}, habilidades y evoluciones.`
      : `Complete data for ${localizedName} (#${String(pokemon.id).padStart(4, "0")}) on PokéData: base stats, weakness chart for type ${typesFormatted}, abilities, and evolutions.`;

    const imageUrl = pokemon.image ? spriteUrl(pokemon.image) : artworkUrl(pokemon.id);

    return pageMetadata({
      locale,
      title: localizedName,
      description,
      paths,
      keywords: isEs
        ? [
            localizedName.toLowerCase(),
            `estadisticas de ${localizedName.toLowerCase()}`,
            `debilidades de ${localizedName.toLowerCase()}`,
            `evolucion ${localizedName.toLowerCase()}`,
            "pokedex",
            "pokedata",
          ]
        : [
            localizedName.toLowerCase(),
            `${localizedName.toLowerCase()} base stats`,
            `${localizedName.toLowerCase()} weaknesses`,
            `${localizedName.toLowerCase()} evolution`,
            "pokedex",
            "pokedata",
          ],
      image: { url: imageUrl, width: 475, height: 475, alt: localizedName },
    });
  } catch {
    // Sin datos (un slug que no existe responde con la 404 ya en streaming,
    // con estado 200): fuera de los buscadores
    const fallbackFormatted = formatPokemonDisplayName(activePokemonName);
    return pageMetadata({
      locale,
      title: fallbackFormatted,
      description: isEs
        ? `Detalles, estadísticas y evoluciones de ${fallbackFormatted} en PokéData.`
        : `Pokémon details, stats, and evolution for ${fallbackFormatted} on PokéData.`,
      paths,
      index: false,
    });
  }
}

export default async function PokemonPage({ params }: PageProps) {
  const { locale, name } = await params;

  // Resuelve alias como "colmilargo" -> "great-tusk"
  const canonicalName = resolveCanonicalPokemonName(name);

  const BASE_URL = "https://pokeapi.co/api/v2";

  // 1. Las especies están todas en el índice local. Lo que no está es una
  // forma (rotom-wash, un id): se redirige a la ficha de su especie con
  // ?variant=, sin pedir los datos de la ficha. Si PokéAPI tampoco la
  // conoce, 404
  if (!getIndexedId(canonicalName)) {
    let baseSpeciesName: string | undefined;
    let unknown = false;
    try {
      const rawRes = await fetch(
        `${BASE_URL}/pokemon/${encodeURIComponent(canonicalName.toLowerCase())}`,
        { next: { revalidate: 604800 } },
      );
      unknown = rawRes.status === 404;
      if (rawRes.ok) baseSpeciesName = (await rawRes.json()).species?.name;
    } catch {
      // PokéAPI no responde: se intenta la ficha tal cual
    }
    // PokéAPI no la conoce: 404 sin pedir más
    if (unknown) notFound();

    if (
      baseSpeciesName &&
      baseSpeciesName.toLowerCase() !== canonicalName.toLowerCase()
    ) {
      // En español, si la especie base tiene alias propio, usamos su slug localizado
      const localizedBaseName =
        locale === "es" && CANONICAL_TO_SPANISH[baseSpeciesName.toLowerCase()]
          ? CANONICAL_TO_SPANISH[baseSpeciesName.toLowerCase()]
          : baseSpeciesName.toLowerCase();

      redirect(
        `/${locale}/pokemon/${localizedBaseName}?variant=${canonicalName.toLowerCase()}`,
      );
    }
  }

  // 2. Datos de la ficha y cadena evolutiva, con la especie pedida una vez
  let pokemon, evolutionChain;
  try {
    ({ pokemon, evolutionChain } = await getPokemonPageData(canonicalName));
  } catch (error) {
    console.error("Error fetching Pokémon details:", error);
    notFound();
  }

  // Los adyacentes salen del índice local
  const adjacent = await getAdjacentPokemon(pokemon.id);

  return (
    <PokemonDetailView
      pokemon={pokemon}
      evolutionChain={evolutionChain}
      prevPokemon={adjacent.prev}
      nextPokemon={adjacent.next}
      locale={locale}
    />
  );
}
