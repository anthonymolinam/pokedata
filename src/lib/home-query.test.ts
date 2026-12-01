import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  countResults,
  getFilteredIds,
  getSearchMatches,
  parseHomeApiQuery,
  type HomeQueryDeps,
  type Query,
} from "@/lib/home-query";
import { encodeFavoritesCookie } from "@/lib/favorites";
import { GENERATIONS } from "@/constants/generations";

// Datos sin red: el índice local (nombre y tipos, en orden de número) hace de
// PokéAPI para los tipos y la búsqueda
const index: string[][] = JSON.parse(
  readFileSync(new URL("../data/pokemon-index.json", import.meta.url), "utf8"),
);

const deps: HomeQueryDeps = {
  async searchPokemonMatches(q) {
    const clean = q.toLowerCase();
    if (/^\d+$/.test(clean)) {
      const id = Number(clean);
      return index[id - 1] ? [{ id, name: index[id - 1][0] }] : [];
    }
    return index
      .map((row, i) => ({ id: i + 1, name: row[0] }))
      .filter((p) => p.name.includes(clean));
  },
  async getFilteredPokemonIds({ types, genId }) {
    const gen = GENERATIONS.find((g) => g.id === genId);
    return index
      .map((row, i) => ({ id: i + 1, types: row.slice(1) }))
      .filter((p) => types.every((t) => p.types.includes(t)))
      .filter((p) => !gen || (p.id >= gen.startId && p.id <= gen.endId))
      .map((p) => p.id);
  },
};

// Bulbasaur, Charizard, Pikachu, Mewtwo, Typhlosion, Garchomp, Gholdengo
const FAVORITES = [1, 6, 25, 150, 157, 445, 1000];

const query = (over: Partial<Query> = {}): Query => ({
  types: [],
  genId: null,
  q: "",
  fav: true,
  favorites: FAVORITES,
  ...over,
});

const ids = (list: { id: number }[]) => list.map((m) => m.id);

// --- Intersecciones ---

test("solo favoritos: sus números en orden", async () => {
  assert.deepEqual(await getFilteredIds(query(), deps), FAVORITES);
  assert.equal(await countResults(query(), deps), FAVORITES.length);
});

test("favoritos con región", async () => {
  assert.deepEqual(await getFilteredIds(query({ genId: 1 }), deps), [1, 6, 25, 150]);
  assert.deepEqual(await getFilteredIds(query({ genId: 2 }), deps), [157]);
});

test("favoritos con tipos", async () => {
  assert.deepEqual(await getFilteredIds(query({ types: ["fire"] }), deps), [6, 157]);
  assert.deepEqual(await getFilteredIds(query({ types: ["fire", "flying"] }), deps), [6]);
  assert.deepEqual(
    await getFilteredIds(query({ types: ["dragon"], genId: 4 }), deps),
    [445],
  );
});

test("favoritos con búsqueda", async () => {
  // «char» da Charmander, Charmeleon, Charizard…; de los favoritos solo Charizard
  assert.deepEqual(ids(await getSearchMatches(query({ q: "char" }), deps)), [6]);
  assert.deepEqual(ids(await getSearchMatches(query({ q: "25" }), deps)), [25]);
  assert.equal(await countResults(query({ q: "char" }), deps), 1);
  // Búsqueda, tipos y región a la vez
  assert.deepEqual(
    ids(await getSearchMatches(query({ q: "o", types: ["fire"], genId: 2 }), deps)),
    [157],
  );
});

test("la intersección vacía da 0, no todos", async () => {
  assert.deepEqual(await getFilteredIds(query({ genId: 3 }), deps), []);
  assert.deepEqual(await getFilteredIds(query({ types: ["ice"] }), deps), []);
  assert.deepEqual(await getSearchMatches(query({ q: "squirtle" }), deps), []);
  assert.equal(await countResults(query({ q: "squirtle" }), deps), 0);
  assert.equal(await countResults(query({ favorites: [] }), deps), 0);
  assert.equal(await countResults(query({ favorites: [], types: ["fire"] }), deps), 0);
});

test("sin ?fav=1 todo sigue como antes", async () => {
  const none = query({ fav: false, favorites: null });
  assert.equal(await getFilteredIds(none, deps), null);
  assert.equal(await countResults(none, deps), 1025);
  assert.equal(await countResults({ ...none, genId: 1 }, deps), 151);
  assert.equal(
    (await getSearchMatches({ ...none, q: "char" }, deps)).length,
    (await deps.searchPokemonMatches("char")).length,
  );
});

// --- GET /api/home?fav=<mapa de bits>&types=&gen=&q= ---

test("/api/home: la lista llega en ?fav= y filtra igual", async () => {
  const fav = encodeFavoritesCookie(FAVORITES);
  const combos: [string, Partial<Query>][] = [
    ["", {}],
    ["gen=1", { genId: 1 }],
    ["types=fire", { types: ["fire"] }],
    ["q=char", { q: "char" }],
    ["gen=9&types=water", { genId: 9, types: ["water"] }],
  ];
  for (const [extra, over] of combos) {
    const browser = parseHomeApiQuery(new URLSearchParams(`fav=${fav}&${extra}`));
    assert.ok(browser);
    assert.deepEqual(browser, query(over));
    assert.equal(await countResults(browser, deps), await countResults(query(over), deps));
  }
});

test("/api/home: ?fav= que no es válido no se adivina", () => {
  for (const fav of ["", "1", "2.AQ", "1.@@", "1." + "A".repeat(4000), "1." + "_".repeat(200)]) {
    assert.equal(parseHomeApiQuery(new URLSearchParams({ fav })), null, fav.slice(0, 12));
  }
  assert.deepEqual(parseHomeApiQuery(new URLSearchParams("fav=1."))?.favorites, []);
});

test("/api/home: sin ?fav= no se filtra por favoritos", async () => {
  const q = parseHomeApiQuery(new URLSearchParams("gen=1&q=char&types="));
  assert.deepEqual(q, query({ fav: false, favorites: null, genId: 1, q: "char" }));
  const none = parseHomeApiQuery(new URLSearchParams(""));
  assert.ok(none);
  assert.equal(await countResults(none, deps), 1025);
  // "1." es una lista vacía válida: 0, no todos
  const empty = parseHomeApiQuery(new URLSearchParams("fav=1."));
  assert.ok(empty);
  assert.equal(await countResults(empty, deps), 0);
});
