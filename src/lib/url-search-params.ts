"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";

// La query de la barra para páginas estáticas. useSearchParams en una página
// prerenderizada obliga a envolverla en Suspense y a pintar solo el fallback
// en el HTML; esto no: en el servidor y al hidratar la query está vacía (el
// HTML estático es el de la página sin parámetros) y justo después se lee la
// real de window.location. SearchParamsSync, montado una vez en el layout,
// avisa en cada navegación de Next (push, replace, history.replaceState).

const EVENT = "pokedata-search-params";
const EMPTY = new URLSearchParams();

let lastSearch: string | null = null;
let lastParams = EMPTY;

function getSnapshot(): URLSearchParams {
  const search = window.location.search;
  if (search !== lastSearch) {
    lastSearch = search;
    lastParams = new URLSearchParams(search);
  }
  return lastParams;
}

const getServerSnapshot = () => EMPTY;

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("popstate", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("popstate", onChange);
  };
}

// Solo lectura: para cambiarla, una URLSearchParams nueva a partir de esta
export function useUrlSearchParams(): URLSearchParams {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

// Va dentro de <Suspense fallback={null}>: en las páginas estáticas se monta
// solo en el navegador. Cuando Next cambia la query, ya está en la barra.
export function SearchParamsSync() {
  const key = useSearchParams().toString();
  useEffect(() => {
    window.dispatchEvent(new Event(EVENT));
  }, [key]);
  return null;
}
