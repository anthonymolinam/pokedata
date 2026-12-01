import type { Metadata } from "next";
import { getPaginatedPokemonList } from "@/lib/pokeapi";
import { HOME_PAGE_SIZE } from "@/lib/home-query";
import { getDictionary } from "@/constants/translations";
import { Locale } from "@/lib/locale";
import { pageMetadata } from "@/lib/metadata";
import HomeHero from "@/components/home/HomeHero";
import PokemonGrid from "@/components/home/PokemonGrid";
import PokemonFiltersBar from "@/components/home/PokemonFiltersBar";
import {
  HomeResultCount,
  HomeResultGrid,
} from "@/components/home/HomeQueryResults";

// Estática y regenerada cada hora (ISR): el Pokémon del día cambia a las 00:00
// UTC y el navegador lo corrige si el HTML es del día anterior
export const revalidate = 3600;

interface PageProps {
  params: Promise<{ locale: string }>;
}

// La canónica es la portada sin filtros ni página: son vistas de la misma
export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale: Locale = rawLocale === "en" ? "en" : "es";
  const { meta } = getDictionary(locale);

  return pageMetadata({
    locale,
    title: { absolute: meta.homeTitle },
    description: meta.homeDescription,
    paths: { es: "/es", en: "/en" },
  });
}

// El HTML es la Pokédex Nacional, página 1. La búsqueda, los filtros, los
// favoritos y las demás páginas viven en la URL y los resuelve el navegador
// con /api/home (HomeQueryResults), así la portada no se renderiza en cada
// petición
export default async function HomePage({ params }: PageProps) {
  const { locale: rawLocale } = await params;
  const locale: Locale = rawLocale === "en" ? "en" : "es";
  const { pokemon, totalPages } = await getPaginatedPokemonList(1, HOME_PAGE_SIZE);

  return (
    <div>
      <HomeHero locale={locale} />

      <section
        id="pokedex"
        aria-labelledby="pokedex-title"
        className="mt-6 md:mt-8 scroll-mt-24"
      >
        <PokemonFiltersBar
          locale={locale}
          count={<HomeResultCount>1025 Pokémon</HomeResultCount>}
        />

        <HomeResultGrid locale={locale}>
          <PokemonGrid
            initialList={pokemon}
            currentPage={1}
            totalPages={totalPages}
            nextPageHref={totalPages > 1 ? `/${locale}?page=2#pokedex` : undefined}
            locale={locale}
          />
        </HomeResultGrid>
      </section>
    </div>
  );
}
