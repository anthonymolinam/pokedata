"use client";

import TypeChart, { type TypeSelection } from "@/components/types/TypeChart";
import { isPokemonType } from "@/constants/typeColors";
import { useUrlSearchParams } from "@/lib/url-search-params";
import { Locale } from "@/lib/locale";

// La tabla con la fila (?atk=fire) o la columna (?def=fire) elegida; los
// enlaces antiguos con ?type= abren la fila. La página es estática: el HTML
// es la tabla sin selección y la de la URL se aplica al hidratar
export default function TypeChartFromUrl({
  locale,
  basePath,
}: {
  locale: Locale;
  basePath: string;
}) {
  const params = useUrlSearchParams();
  const attacker = params.get("atk") ?? params.get("type");
  const def = params.get("def");

  let selected: TypeSelection | null = null;
  if (attacker && isPokemonType(attacker)) selected = { axis: "atk", type: attacker };
  else if (def && isPokemonType(def)) selected = { axis: "def", type: def };

  return <TypeChart locale={locale} basePath={basePath} selected={selected} />;
}
