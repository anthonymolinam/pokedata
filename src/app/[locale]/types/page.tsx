import type { Metadata } from "next";
import TypeChartFromUrl from "@/components/types/TypeChartFromUrl";
import { getLocalizedPath } from "@/constants/routes";
import { Locale } from "@/lib/locale";
import { getDictionary } from "@/constants/translations";
import { pageMetadata } from "@/lib/metadata";

interface PageProps {
  params: Promise<{ locale: string }>;
}

// La canónica no lleva ?atk= ni ?def=: la selección es una vista de la tabla
export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale: Locale = rawLocale === "en" ? "en" : "es";
  const { meta } = getDictionary(locale);

  return pageMetadata({
    locale,
    title: meta.types,
    description: meta.typesDescription,
    paths: {
      es: getLocalizedPath("es", "types"),
      en: getLocalizedPath("en", "types"),
    },
  });
}

// Tabla de tipos (DESIGN.md §4.5), estática. La fila elegida llega en
// ?atk=fire y la columna en ?def=fire; las lee el navegador (TypeChartFromUrl)
export default async function TypesPage({ params }: PageProps) {
  const { locale: rawLocale } = await params;
  const locale: Locale = rawLocale === "en" ? "en" : "es";

  return (
    <TypeChartFromUrl locale={locale} basePath={getLocalizedPath(locale, "types")} />
  );
}
