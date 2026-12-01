// Lo que le falta a src/data/pokemon-index.json para pintar una tarjeta sin
// pedir nada a PokéAPI: la suma de estadísticas base de cada uno de los 1025
// Pokémon (forma por defecto) y, solo cuando no coincide con la especie, el
// nombre de esa forma ("deoxys-normal") o una imagen que no sea el artwork
// oficial de siempre. Se guarda en src/data/pokemon-summaries.json:
// { "totals": [318, 405, …], "forms": { "386": "deoxys-normal" }, "images": {} }
//
// Uso: npm run pokemon-summaries
// Son 1025 peticiones a PokéAPI (de 16 en 16); solo hace falta repetirlo si
// PokéAPI cambia las estadísticas o añade Pokémon.

import { writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = resolve(ROOT, "src/data/pokemon-summaries.json");
const API = "https://pokeapi.co/api/v2";
const MAX_ID = 1025;
const CONCURRENCY = 16;
const ARTWORK =
  "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork";

async function getJson(path, attempt = 1) {
  const res = await fetch(`${API}/${path}`);
  if (res.ok) return res.json();
  if (attempt < 4) return getJson(path, attempt + 1);
  throw new Error(`HTTP ${res.status} en ${path}`);
}

async function main() {
  const totals = Array.from({ length: MAX_ID }, () => 0);
  const forms = {};
  const images = {};

  let next = 1;
  const worker = async () => {
    while (next <= MAX_ID) {
      const id = next++;
      const data = await getJson(`pokemon/${id}`);
      totals[id - 1] = data.stats.reduce((sum, s) => sum + s.base_stat, 0);
      if (data.species && data.name !== data.species.name) forms[id] = data.name;
      const image =
        data.sprites.other?.["official-artwork"]?.front_default ??
        data.sprites.front_default ??
        "/placeholder.png";
      if (image !== `${ARTWORK}/${id}.png`) images[id] = image;
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  await writeFile(OUT, `${JSON.stringify({ totals, forms, images })}\n`);
  console.log(
    `${MAX_ID} Pokémon; ${Object.keys(forms).length} formas con otro nombre, ${Object.keys(images).length} imágenes distintas → ${OUT}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
