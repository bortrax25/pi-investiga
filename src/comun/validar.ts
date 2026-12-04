// Valida salidas de modelo contra schemas/ (JSON Schema 2020-12).
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";

const dir = join(import.meta.dirname, "..", "..", "schemas");
const ajv = new (Ajv2020 as unknown as typeof Ajv2020.default)({ allErrors: true, strict: false });
for (const f of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
  ajv.addSchema(JSON.parse(readFileSync(join(dir, f), "utf8")), f.replace(".json", ""));
}

export type Esquema = "brief" | "plan" | "revision" | "final" | "afirmacion" | "matriz" | "evento" | "candidatas" | "triaje" | "revision_fria";

export function validar<T>(esquema: Esquema, dato: unknown): T {
  const v = ajv.getSchema(esquema)!;
  if (!v(dato)) {
    const errores = (v.errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message}`).join("; ");
    throw new Error(`no cumple el esquema ${esquema}: ${errores}`);
  }
  return dato as T;
}

const porHerramienta = new Map<string, ReturnType<typeof ajv.compile>>();
/** Valida los argumentos de una herramienta contra su inputSchema. El error nombra lo que falta y lo que sobra,
 *  para que el modelo se corrija en un solo reintento (p. ej. si renombró `markdown` como `texto`). */
export function validarArgumentos(herramienta: string, esquema: any, args: unknown): void {
  let v = porHerramienta.get(herramienta);
  if (!v) { v = ajv.compile(esquema); porHerramienta.set(herramienta, v); }
  if (v(args)) return;
  const faltan = new Set<string>(), sobran = new Set<string>(), otros: string[] = [];
  for (const e of v.errors ?? []) {
    const en = e.instancePath || "";
    if (e.keyword === "required") faltan.add(`${en}/${(e.params as any).missingProperty}`.replace(/^\//, ""));
    else if (e.keyword === "additionalProperties") sobran.add(`${en}/${(e.params as any).additionalProperty}`.replace(/^\//, ""));
    else otros.push(`${en || "/"} ${e.message}`);
  }
  const firma = (o: any): string => o?.type === "object"
    ? `{${Object.entries(o.properties ?? {}).map(([k, p]: [string, any]) => `${k}${(o.required ?? []).includes(k) ? "" : "?"}: ${p.enum ? p.enum.join("|") : p.type === "array" ? `[${firma(p.items)}]` : p.type === "object" ? firma(p) : p.type}`).join(", ")}}`
    : String(o?.type ?? "any");
  throw new Error(`argumentos inválidos para ${herramienta}.${faltan.size ? ` Faltan: ${[...faltan].join(", ")}.` : ""}${sobran.size ? ` No existen: ${[...sobran].join(", ")}.` : ""}${otros.length ? ` ${otros.slice(0, 4).join("; ")}.` : ""} Firma esperada: ${firma(esquema)}`);
}
