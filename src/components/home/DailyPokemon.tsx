"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Artwork from "@/components/common/Artwork";
import Die from "@/components/common/Die";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import { formatPokemonDisplayName } from "@/lib/pokemon-display-name";
import { ARTWORK_SIZE, artworkUrl, figureStyle } from "@/lib/artwork";
import {
  getDailyPokemonFor,
  pickDistinctTypes,
  utcDateKey,
  type DailyPokemon as Daily,
} from "@/lib/daily";
import { CANONICAL_TO_SPANISH } from "@/constants/pokemonAliases";
import { getDictionary } from "@/constants/translations";
import { Locale } from "@/lib/locale";

const BOUNCE = [0.34, 1.56, 0.64, 1] as const;

interface DailyPokemonProps {
  locale: Locale;
  today: Daily[];
  // Día UTC con el que el servidor calculó `today` (AAAA-MM-DD)
  dateKey: string;
}

// Pokémon del día (DESIGN.md §4.2): tres columnas en el color de su tipo
// principal, cada una un enlace a la ficha, y un dado que baraja otros tres
// con la misma regla de tipos distintos. Lo barajado no se guarda.
export default function DailyPokemon({ locale, today: serverToday, dateKey }: DailyPokemonProps) {
  const reduceMotion = useReducedMotion();
  const { hero, card } = getDictionary(locale);
  // Solo el dado cambia lo que se ve: buscar o filtrar vuelve a renderizar la
  // página y trae un `today` nuevo, pero con los mismos Pokémon
  const [shuffled, setShuffled] = useState<Daily[] | null>(null);
  // La portada es estática y se regenera cada hora: si su HTML es del día UTC
  // anterior, los de hoy se calculan aquí con el índice
  const [fresh, setFresh] = useState<Daily[] | null>(null);
  useEffect(() => {
    const now = new Date();
    if (utcDateKey(now) === dateKey) return;
    let cancelled = false;
    import("@/data/pokemon-index.json").then(({ default: index }) => {
      if (!cancelled) setFresh(getDailyPokemonFor(index, now));
    });
    return () => {
      cancelled = true;
    };
  }, [dateKey]);
  const today = fresh ?? serverToday;
  const [spins, setSpins] = useState(0);
  const shown = shuffled ?? today;

  const shuffle = async () => {
    setSpins((n) => n + 1);
    // El índice id → tipos solo se descarga la primera vez que se usa el dado
    const { default: index } = await import("@/data/pokemon-index.json");
    setShuffled(pickDistinctTypes(index, Math.random));
  };

  const hrefFor = (name: string) =>
    `/${locale}/pokemon/${(locale === "es" && CANONICAL_TO_SPANISH[name]) || name}`;

  return (
    <section aria-labelledby="daily-title" className="flex flex-col">
      <div className="flex items-center gap-3 min-h-11 md:min-h-12 mb-2 md:mb-3">
        <div className="flex flex-wrap items-baseline gap-x-3 min-w-0">
          <h2 id="daily-title" className="text-lead font-black">
            {hero.daily}
          </h2>
          {shuffled && (
            <button
              type="button"
              onClick={() => setShuffled(null)}
              className="font-extrabold text-small underline underline-offset-4 decoration-2 cursor-pointer"
            >
              {hero.backToToday}
            </button>
          )}
        </div>
        <motion.button
          type="button"
          aria-label={hero.shuffle}
          onClick={shuffle}
          animate={{ rotate: reduceMotion ? 0 : spins * 360 }}
          transition={{ duration: 0.5, ease: BOUNCE }}
          whileTap={{ scale: 0.92 }}
          className="ml-auto grid place-items-center size-11 md:size-12 shrink-0 rounded-pill bg-surface dark:bg-control cursor-pointer"
        >
          <Die />
        </motion.button>
      </div>

      <ul className="grid grid-cols-3 gap-2 md:gap-3">
        {shown.map((pokemon, i) => (
          <li key={i} className="h-[150px] md:h-[280px]">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={pokemon.id}
                className="h-full"
                initial={{ opacity: 0, y: reduceMotion ? 0 : 14 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{
                  opacity: { duration: 0.2, delay: i * 0.06 },
                  y: { duration: 0.45, ease: BOUNCE, delay: i * 0.06 },
                }}
              >
                <Link
                  href={hrefFor(pokemon.name)}
                  // Sin precarga, como las tarjetas de la rejilla (PokemonCard)
                  prefetch={false}
                  aria-label={`${hero.viewCard} ${formatPokemonDisplayName(pokemon.name)}`}
                  data-type={pokemon.types[0]}
                  className="group relative flex h-full items-end p-2.5 md:p-4 overflow-hidden rounded-surface [--pill:2.5rem] md:[--pill:3.5rem] bg-field text-ink [container-type:size] focus-visible:outline-ink motion-safe:transition-transform duration-[350ms] ease-[cubic-bezier(.34,1.56,.64,1)] motion-safe:hover:-translate-y-1.5 active:scale-[0.98]"
                >
                  {/* Misma normalización que las tarjetas (§4.3): la figura
                      opaca mide el 86 % de la zona por encima de la pastilla
                      (--pill, con su relleno) o el 86 % del ancho si es muy
                      ancha, se apoya justo encima de la pastilla y nunca pasa
                      de su tamaño real. Así se ve entera, con margen, y el
                      rebote del hover tampoco la recorta */}
                  <span
                    aria-hidden="true"
                    className="absolute motion-safe:transition-transform duration-500 ease-[cubic-bezier(.34,1.56,.64,1)] motion-safe:group-hover:scale-[1.06] motion-safe:group-hover:-rotate-3"
                    style={figureStyle(pokemon.id, {
                      height: "calc((100cqh - var(--pill)) * 0.86)",
                      maxWidth: "86cqw",
                      centerX: "50%",
                      bottom: "calc(100cqh - var(--pill) - 3cqh)",
                      maxSize: `${ARTWORK_SIZE}px`,
                    })}
                  >
                    <Artwork
                      src={artworkUrl(pokemon.id)}
                      alt=""
                      fill
                      sizes="(min-width: 768px) 475px, 240px"
                      loading="eager"
                      className="object-contain"
                    />
                  </span>
                  <span
                    aria-hidden="true"
                    className="relative flex max-w-full items-baseline gap-1.5 rounded-pill bg-surface px-3 py-1 md:px-3.5 md:py-1.5"
                  >
                    <span className="truncate font-black text-small md:text-body">
                      {formatPokemonDisplayName(pokemon.name)}
                    </span>
                    <span className="hidden num font-bold text-small @min-[11rem]:inline">
                      {card.number} {pokemon.id}
                    </span>
                  </span>
                </Link>
              </motion.div>
            </AnimatePresence>
          </li>
        ))}
      </ul>
    </section>
  );
}
