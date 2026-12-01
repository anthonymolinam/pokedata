// Resumen de una forma (Vulpix de Alola) para la cadena evolutiva de la ficha.
// Lo pide el navegador directamente a PokéAPI al elegir una forma regional:
// no pasa por el Worker
export async function getPokemonVariantSummary(nameOrId: string): Promise<{
  id: number;
  name: string;
  image: string;
  types: string[];
} | null> {
  try {
    const res = await fetch(
      `https://pokeapi.co/api/v2/pokemon/${encodeURIComponent(nameOrId.toLowerCase())}`,
    );
    if (!res.ok) return null;
    const data: {
      id: number;
      name: string;
      types: { type: { name: string } }[];
      sprites: {
        front_default: string | null;
        other?: { "official-artwork"?: { front_default: string | null } };
      };
    } = await res.json();
    return {
      id: data.id,
      name: data.name,
      image:
        data.sprites.other?.["official-artwork"]?.front_default ??
        data.sprites.front_default ??
        "/placeholder.png",
      types: data.types.map((t) => t.type.name),
    };
  } catch {
    return null;
  }
}
