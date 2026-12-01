"use client";

import { useEffect, useState } from "react";
import TypeChart, { type TypeSelection } from "@/components/types/TypeChart";
import { isPokemonType } from "@/constants/typeColors";
import { useUrlSearchParams } from "@/lib/url-search-params";
import { Locale } from "@/lib/locale";

// La tabla con la fila (?atk=fire) o la columna (?def=fire) elegida; los
// enlaces antiguos con ?type= abren la fila. La página es estática: el HTML
// es la tabla sin selección y la de la URL se aplica al hidratar. Al elegir
// una cabecera, la selección se guarda aquí y la URL se actualiza con
// history.replaceState: ninguna petición al servidor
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

  let fromUrl: TypeSelection | null = null;
  if (attacker && isPokemonType(attacker)) fromUrl = { axis: "atk", type: attacker };
  else if (def && isPokemonType(def)) fromUrl = { axis: "def", type: def };

  // undefined: manda la URL (carga, atrás/adelante)
  const [chosen, setChosen] = useState<TypeSelection | null | undefined>();
  useEffect(() => {
    const reset = () => setChosen(undefined);
    window.addEventListener("popstate", reset);
    return () => window.removeEventListener("popstate", reset);
  }, []);

  const select = (selection: TypeSelection | null) => {
    setChosen(selection);
    window.history.replaceState(
      window.history.state,
      "",
      selection ? `${basePath}?${selection.axis}=${selection.type}` : basePath,
    );
  };

  return (
    <TypeChart
      locale={locale}
      basePath={basePath}
      selected={chosen === undefined ? fromUrl : chosen}
      onSelect={select}
    />
  );
}
