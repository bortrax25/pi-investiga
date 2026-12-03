// Normalización única, compartida por fuentes y fragmentos (ARQUITECTURA §7).
export function normalizar(texto: string): string {
  return texto
    .normalize("NFKC")
    .replace(/­/g, "") // guion blando
    .replace(/[‘’‚‛′´`]/g, "'")
    .replace(/[“”„‟″«»]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}
