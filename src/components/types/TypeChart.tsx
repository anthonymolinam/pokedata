"use client";

import { POKEMON_TYPES, TYPE_CHART, type PokemonType } from "@/constants/typeChart";
import { getDictionary } from "@/constants/translations";
import { Locale } from "@/lib/locale";

// Tipo elegido en la tabla: una fila (atacante, ?atk=) o una columna
// (defensor, ?def=)
export interface TypeSelection {
  axis: "atk" | "def";
  type: PokemonType;
}

interface TypeChartProps {
  locale: Locale;
  basePath: string;
  selected: TypeSelection | null;
  // Elegir una cabecera: la tabla la resuelve el cliente sin pedir nada al
  // servidor; el href sigue ahí para abrir en otra pestaña y sin JavaScript
  onSelect?: (selection: TypeSelection | null) => void;
}

const press = "active:scale-[0.96] motion-safe:transition-transform duration-150";

// Enlace a la misma página con otra fila o columna elegida; sin selección,
// vuelve a la tabla limpia. Funciona igual sin JavaScript.
const hrefFor = (basePath: string, selection: TypeSelection | null) =>
  selection ? `${basePath}?${selection.axis}=${selection.type}` : basePath;

// Pulsar la cabecera ya elegida quita la selección; pulsar otra la cambia
const toggle = (
  selected: TypeSelection | null,
  axis: TypeSelection["axis"],
  type: PokemonType,
): TypeSelection | null =>
  selected?.axis === axis && selected.type === type ? null : { axis, type };

// 32px de alto: las 19 filas y la franja del título caben en 1440×900. El
// ancho lo reparte la tabla entre las 18 columnas (unos 57px a 1440)
const CELL = "relative h-8 rounded-md text-center align-middle text-small font-black num";

// Cómo se ve una celda según la selección: dentro de la fila o columna elegida,
// atenuada fuera de ella, o normal sin selección
type CellState = "line" | "dim" | "none";

interface CellProps {
  value: number;
  // Columna de la celda, para la guía de hover de globals.css
  col: PokemonType;
  state: CellState;
  // Tooltip de hover («Fuego → Planta: ×2») y hacia dónde se abre en los
  // bordes, para que no se salga de la tabla
  tip: string;
  edge?: "start" | "end";
}

// Celda de la matriz: ×2 en tinta, ×½ en step, ×0 en tinta con rayas a 45° y ×1
// vacía. El multiplicador siempre se lee como texto, nunca solo como color.
function Cell({ value, col, state, tip, edge }: CellProps) {
  const attrs = {
    "data-col": col,
    "data-tip": tip,
    ...(edge ? { "data-tip-edge": edge } : {}),
    ...(state === "dim" ? { "data-dim": "" } : {}),
  };

  if (value === 2) {
    return (
      <td {...attrs} className={`${CELL} bg-ink text-bone`}>
        <span aria-hidden="true">2</span>
        <span className="sr-only">×2</span>
      </td>
    );
  }
  if (value === 0.5) {
    return (
      <td {...attrs} className={`${CELL} bg-step text-ink`}>
        <span aria-hidden="true">½</span>
        <span className="sr-only">×½</span>
      </td>
    );
  }
  if (value === 0) {
    return (
      <td {...attrs} className={`${CELL} type-zero text-bone`}>
        <span aria-hidden="true">0</span>
        <span className="sr-only">×0</span>
      </td>
    );
  }
  return (
    <td {...attrs} className={`${CELL} ${state === "line" ? "type-cross" : "type-one"}`}>
      <span className="sr-only">×1</span>
    </td>
  );
}

// Fila y columna comparten pastilla: misma altura, letra y relleno
const HEAD = `type-head flex items-center h-8 px-2 rounded-pill bg-field text-field-ink text-small font-extrabold focus-visible:outline-ink ${press}`;
// El borde único de selección (§2.3, regla 8), por dentro de la pastilla:
// nunca invade a las vecinas
const HEAD_SELECTED = "ring-selected";

// Multiplicador tal y como se lee en el tooltip
const MULTIPLIER: Record<number, string> = { 2: "×2", 1: "×1", 0.5: "×½", 0: "×0" };

// Tabla de tipos (DESIGN.md §4.5): una franja con el título y la explicación,
// y debajo la matriz 18×18, que es también el selector. Filas =
// tipo que ataca, columnas = tipo que recibe. Pulsar la cabecera de una fila o
// columna la tiñe de su field y atenúa el resto; al pasar el ratón por una
// celda, su fila y su columna se marcan como guía y un tooltip dice el
// enfrentamiento («Fuego → Planta: ×2», en globals.css). Cabe entera en
// 1440×900; en móvil se desplaza en horizontal con la columna de atacantes
// fija. La selección vive en la URL (?atk= o ?def=), así que se puede compartir.
export default function TypeChart({ locale, basePath, selected, onSelect }: TypeChartProps) {
  // Clic normal: se queda en la página (sin petición ?_rsc=); con Ctrl, ⌘, Mayús
  // o clic central, el navegador abre el enlace
  const pick = (selection: TypeSelection | null) => (e: React.MouseEvent) => {
    if (!onSelect || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onSelect(selection);
  };
  const { typeChart: t, typeNames } = getDictionary(locale);

  const isSelected = (axis: TypeSelection["axis"], type: PokemonType) =>
    selected?.axis === axis && selected.type === type;
  const cellState = (atk: PokemonType, def: PokemonType): CellState => {
    if (!selected) return "none";
    const inLine = selected.axis === "atk" ? atk === selected.type : def === selected.type;
    return inLine ? "line" : "dim";
  };
  // Las cabeceras del eje elegido que no son la elegida también se atenúan
  const headDim = (axis: TypeSelection["axis"], type: PokemonType) =>
    selected?.axis === axis && selected.type !== type ? { "data-dim": "" } : {};

  return (
    <section
      aria-labelledby="types-title"
      data-field="surface"
      className="rounded-surface bg-surface text-ink py-5"
    >
      <div className="px-5 md:px-6">
        <h1 id="types-title" className="text-lead font-black">
          {t.title}
        </h1>
        <p id="types-caption" className="mt-1 text-body">
          {t.caption}
        </p>
      </div>

      <div
        {...(selected ? { "data-type": selected.type } : {})}
        // relative: es el bloque contenedor de todas las etiquetas sr-only
        // (absolutas) de la tabla. Sin él, las de las cabeceras se escapan del
        // scroll y ensanchan la página en móvil
        className="relative mt-1 py-2 overflow-x-auto overscroll-x-contain custom-scrollbar"
      >
        <table
          aria-describedby="types-caption"
          className="type-matrix w-full min-w-[50rem] table-fixed border-separate border-spacing-[3px]"
        >
          <thead>
            <tr>
              {/* table-fixed: este ancho fija la columna de atacantes (relleno
                  más la pastilla de 104px; a la derecha, el mismo margen) y el resto se reparte a partes
                  iguales */}
              <td className="sticky left-0 z-10 w-[8.25rem] md:w-[8.5rem] bg-surface pl-5 md:pl-6 pr-2">
                <span className="sr-only">{t.corner}</span>
              </td>
              {POKEMON_TYPES.map((def) => (
                <th key={def} scope="col" data-col={def} className="p-0 font-extrabold">
                  {/* Abreviatura de tres letras en horizontal; el nombre
                      completo va en title y para lectores de pantalla */}
                  <a
                    href={hrefFor(basePath, toggle(selected, "def", def))}
                    onClick={pick(toggle(selected, "def", def))}
                    data-type={def}
                    title={typeNames[def]}
                    aria-current={isSelected("def", def) ? "true" : undefined}
                    {...headDim("def", def)}
                    className={`${HEAD} justify-center w-full ${isSelected("def", def) ? HEAD_SELECTED : ""}`}
                  >
                    <span aria-hidden="true">{typeNames[def].slice(0, 3)}</span>
                    <span className="sr-only">{typeNames[def]}</span>
                  </a>
                </th>
              ))}
              <td aria-hidden="true" className="w-5 md:w-6" />
            </tr>
          </thead>
          <tbody>
            {POKEMON_TYPES.map((atk) => (
              <tr key={atk}>
                <th
                  scope="row"
                  className="sticky left-0 z-10 bg-surface pl-5 md:pl-6 pr-2 text-left font-extrabold"
                >
                  <a
                    href={hrefFor(basePath, toggle(selected, "atk", atk))}
                    onClick={pick(toggle(selected, "atk", atk))}
                    data-type={atk}
                    aria-current={isSelected("atk", atk) ? "true" : undefined}
                    {...headDim("atk", atk)}
                    className={`${HEAD} w-26 ${isSelected("atk", atk) ? HEAD_SELECTED : ""}`}
                  >
                    {typeNames[atk]}
                  </a>
                </th>
                {POKEMON_TYPES.map((def, index) => (
                  <Cell
                    key={def}
                    value={TYPE_CHART[atk][def]}
                    col={def}
                    state={cellState(atk, def)}
                    tip={`${typeNames[atk]} → ${typeNames[def]}: ${MULTIPLIER[TYPE_CHART[atk][def]]}`}
                    edge={index < 2 ? "start" : index > POKEMON_TYPES.length - 3 ? "end" : undefined}
                  />
                ))}
                <td aria-hidden="true" />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
