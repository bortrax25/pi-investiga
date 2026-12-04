// Datos del BCRP por su API estadística oficial (BCRPData), para el perfil `finanzas`.
// bcrp.gob.pe tiene protección anti-bots (Imperva) que NO se evade; esta API pública es la vía correcta.
// Cada serie se guarda como una fuente citable: el lector extrae afirmaciones con fragmento literal
// de una línea "periodo: valor", igual que de cualquier página.
// API: https://estadisticas.bcrp.gob.pe/estadisticas/series/api/{codigo}/json/{inicio}/{fin}/esp
import { normalizar } from "../evidencia/normalizar.ts";

export type Frecuencia = "A" | "M" | "D";
export interface Serie { codigo: string; nombre: string; frecuencia: Frecuencia; unidad: string; claves: string[] }

/** Series verificadas contra la API el 2026-12-04 (nombre devuelto por la propia API). */
export const CATALOGO: Serie[] = [
  { codigo: "PN01273PM", nombre: "Índice de precios Lima Metropolitana (var% 12 meses) - IPC", frecuencia: "M", unidad: "%", claves: ["inflacion", "ipc", "precios al consumidor", "indice de precios"] },
  { codigo: "PN38705PM", nombre: "Índice de precios Lima Metropolitana (índice Dic.2021 = 100) - IPC", frecuencia: "M", unidad: "índice", claves: ["ipc", "indice de precios"] },
  { codigo: "PD04722MM", nombre: "Tasa de Referencia de la Política Monetaria", frecuencia: "M", unidad: "%", claves: ["tasa de referencia", "politica monetaria", "tasa de interes de referencia", "recorte de tasa", "recortes"] },
  { codigo: "PM04863AA", nombre: "Producto bruto interno - PBI (variación porcentual anual)", frecuencia: "A", unidad: "%", claves: ["pbi", "producto bruto interno", "crecimiento economico", "crecio la economia", "crecimiento de la economia"] },
  { codigo: "PN01728AM", nombre: "Producto bruto interno - PBI (variación porcentual interanual, mensual)", frecuencia: "M", unidad: "%", claves: ["pbi mensual", "produccion nacional", "pbi"] },
  { codigo: "PM05000AA", nombre: "Producto bruto interno por sectores productivos - PBI (millones S/ de 2007)", frecuencia: "A", unidad: "millones S/ de 2007", claves: ["pbi real", "tamano de la economia", "sectores productivos"] },
  { codigo: "PD04637PD", nombre: "Tipo de cambio - TC Interbancario (S/ por US$) - Compra", frecuencia: "D", unidad: "S/ por US$", claves: ["tipo de cambio", "dolar", "sol peruano"] },
  { codigo: "PD04638PD", nombre: "Tipo de cambio - TC Interbancario (S/ por US$) - Venta", frecuencia: "D", unidad: "S/ por US$", claves: ["tipo de cambio", "dolar", "sol peruano"] },
  { codigo: "PN00026MM", nombre: "Reservas Internacionales Netas (millones US$)", frecuencia: "M", unidad: "millones US$", claves: ["reservas internacionales", "rin"] },
  { codigo: "PD38045AM", nombre: "Expectativas empresariales - Índice de expectativas de la economía a 3 meses", frecuencia: "M", unidad: "puntos", claves: ["expectativas empresariales", "expectativas de la economia", "confianza empresarial"] },
  { codigo: "PN01652XM", nombre: "Cotización del cobre - LME (¢US$ por libra, promedio del periodo)", frecuencia: "M", unidad: "¢US$/lb", claves: ["cobre", "precio del cobre", "metales"] },
];

const sinTildes = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Series cuyo tema aparece en el texto (subpregunta + criterio + consultas). Máximo 3 por subpregunta. */
export function seriesRelevantes(texto: string, max = 3): Serie[] {
  const t = sinTildes(texto);
  if (!/(peru|bcrp|lima|soles?\b|inei)/.test(t)) return []; // el BCRP solo informa sobre Perú
  return CATALOGO.map((s) => ({ s, p: s.claves.filter((k) => t.includes(k)).length }))
    .filter((x) => x.p > 0).sort((a, b) => b.p - a.p).slice(0, max).map((x) => x.s);
}

/** Periodo a consultar: los años mencionados (± el anterior, para comparar); si no hay, los últimos 3 años. */
export function periodo(s: Serie, texto: string, hoy = new Date()): [string, string] {
  const anios = [...texto.matchAll(/\b(19[89]\d|20[0-4]\d)\b/g)].map((m) => Number(m[1])).filter((a) => a <= hoy.getFullYear());
  const fin = anios.length ? Math.max(...anios) : hoy.getFullYear() - 1;
  const ini = anios.length ? Math.min(...anios) - 1 : fin - 2;
  if (s.frecuencia === "A") return [`${ini}`, `${fin}`];
  if (s.frecuencia === "M") return [`${ini}-1`, `${fin}-12`];
  return [`${fin}-12-01`, `${fin}-12-31`]; // diarias: el último mes del periodo
}

export const urlApi = (codigo: string, ini: string, fin: string) =>
  `https://estadisticas.bcrp.gob.pe/estadisticas/series/api/${codigo}/json/${ini}/${fin}/esp`;

/** Convierte la respuesta de la API en un documento de texto citable (una línea por periodo). */
export function documentoSerie(s: Serie, d: any, url: string): { titulo: string; texto: string; ultimo: string } | null {
  const periodos = (d?.periods ?? []).filter((p: any) => p?.values?.[0] && !/^n\.?d\.?$/i.test(String(p.values[0]).trim()));
  if (!periodos.length) return null;
  const nombreApi = d?.config?.series?.[0]?.name ?? s.nombre;
  // Punto decimal (uso peruano y del propio BCRP), sin separador de miles: no depende de la configuración regional.
  const fmt = (v: string) => { const n = Number(v); return Number.isFinite(n) ? String(Number(n.toFixed(s.unidad === "%" ? 2 : 3))) : v; };
  const lineas = periodos.map((p: any) => `${p.name}: ${fmt(String(p.values[0]))} ${s.unidad}`.trim());
  const texto = normalizar([
    `Fuente: Banco Central de Reserva del Perú (BCRP), BCRPData, API estadística oficial.`,
    `Serie ${s.codigo}: ${nombreApi}.`,
    `Frecuencia: ${{ A: "anual", M: "mensual", D: "diaria" }[s.frecuencia]}. Unidad: ${s.unidad}.`,
    ...lineas,
    `Consulta: ${url}`,
  ].join("\n"));
  return { titulo: `BCRPData · ${nombreApi} (${s.codigo})`, texto, ultimo: lineas.at(-1)! };
}

/** La API a veces agrega HTML de advertencias de PHP después del JSON ("}<br /><font…"): se toma solo
 *  el primer objeto JSON completo (llaves emparejadas respetando cadenas). */
export function primerObjetoJSON(t: string): string {
  const ini = t.indexOf("{");
  if (ini < 0) return t;
  let prof = 0, enCadena = false, escape = false;
  for (let i = ini; i < t.length; i++) {
    const c = t[i];
    if (enCadena) { if (escape) escape = false; else if (c === "\\") escape = true; else if (c === '"') enCadena = false; continue; }
    if (c === '"') enCadena = true;
    else if (c === "{") prof++;
    else if (c === "}" && --prof === 0) return t.slice(ini, i + 1);
  }
  return t;
}

export async function consultarSerie(s: Serie, ini: string, fin: string, timeoutMs = 30000) {
  const url = urlApi(s.codigo, ini, fin);
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`BCRPData HTTP ${res.status}`);
  const t = await res.text();
  let d: any;
  try { d = JSON.parse(primerObjetoJSON(t)); } catch { throw new Error(`BCRPData: respuesta no JSON (${t.slice(0, 80)})`); }
  return { url, doc: documentoSerie(s, d, url) };
}
