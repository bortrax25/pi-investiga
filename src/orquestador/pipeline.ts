// Máquina de estados de una investigación (ARQUITECTURA §4), independiente del motor.
// La usan la extensión de pi (/investiga, operarios por SDK) y la CLI de simulación (src/sim/correr.ts).
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { Evidencia } from "../evidencia/db.ts";
import { descargar } from "../web/descargar.ts";
import { buscarVarias, ExaSinCuota } from "../web/buscar.ts";
import { validar } from "../comun/validar.ts";

export const RAIZ = join(import.meta.dirname, "..", "..");

// ---------- tipos ----------
export type Uso = { rol: string; modelo: string; usd: number; tin: number; tout: number; ms: number; turnos: number };
export interface LlamadaOpts {
  modelo: string;
  sistema: string;
  prompt: string;
  esquema?: object;       // salida estructurada pedida (JSON Schema)
  herramientas?: string[]; // herramientas de evidencia del rol
  thinking?: string;      // nivel de razonamiento (motores que lo soportan)
  esfuerzo?: string;      // esfuerzo (claude)
}
export interface Respuesta { result: string; structured_output?: unknown; num_turns?: number; _uso: Uso }
export interface Contexto { dir: string; ev: Evidencia }
export type Motor = (rol: string, opts: LlamadaOpts, ctx: Contexto) => Promise<Respuesta>;

export interface Config {
  /** Pregunta nueva, o null si se continúa una corrida existente. */
  pregunta: string | null;
  perfil?: string;
  profundidad?: "rapida" | "estandar" | "profunda";
  /** Carpeta raíz donde se crean las investigaciones. */
  base: string;
  /** Carpeta de una corrida existente (modo continuar). */
  continuar?: string;
  operario: Motor;
  director: Motor;
  modOperario: string;
  modDirector: string;
  esfuerzoDirector?: string;
  paralelo?: number;
  log?: (linea: string) => void;
}
export interface Resultado { id: string; dir: string; estado: string; informe?: string; veredicto?: string; motivo?: string; usos: Uso[] }

// ---------- errores ----------
/** Límite de uso del proveedor (ventana de 5 h, semanal): la corrida se PAUSA, no falla (ARQUITECTURA §8). */
export class LimiteDeUso extends Error {}
export const esLimite = (m: string) => /hit your .*limit|rate.?limit|usage limit|weekly limit|CAPACITY_EXHAUSTED|RESOURCE_EXHAUSTED|quota|\b429\b/i.test(m);
/** Proveedor mal configurado (suscripción, región, acceso al modelo, clave): falla con el motivo claro. */
export class ProveedorNoListo extends Error {}
export const esProveedorNoListo = (m: string) => /subscription is required|Select Global|hosted outside|Model access is disabled|invalid.*api.?key|unauthori[sz]ed|\b40[13]\b/i.test(m);
/** 429 por exceso de peticiones simultáneas (pasa solo): se reintenta. Distinto de la cuota agotada (pausa). */
export const esTransitorio = (m: string) => /rate_limit_error|Rate limit exceeded|try again later|too many requests|overloaded|\b529\b/i.test(m) && !/quota|usage limit|weekly|monthly|hit your/i.test(m);
const ESPERAS_429 = [20, 40, 80, 160, 300];
/** Respuesta cortada, conexión caída, 5xx: errores pasajeros que se reintentan (distintos de configuración y cuota). */
export const esFalloDeRed = (m: string) => /sin respuesta tras|Connection error|Stream ended|finish_reason|ECONNRESET|socket hang up|fetch failed|terminated|ETIMEDOUT|EAI_AGAIN|network|\b50[0234]\b|Bad Gateway|Service Unavailable/i.test(m);
/** Tope global de llamadas simultáneas a modelos en este proceso (todas las investigaciones lo comparten). */
const MAX_LLAMADAS = Number(process.env.PI_INVESTIGA_MAX_LLAMADAS ?? 8);
let llamadasActivas = 0;
const colaLlamadas: (() => void)[] = [];
async function conCupo<T>(f: () => Promise<T>): Promise<T> {
  if (llamadasActivas >= MAX_LLAMADAS) await new Promise<void>((r) => colaLlamadas.push(r));
  else llamadasActivas++;
  try { return await f(); } finally { const sig = colaLlamadas.shift(); if (sig) sig(); else llamadasActivas--; }
}
const abortar = (e: unknown) => e instanceof LimiteDeUso || e instanceof ProveedorNoListo || e instanceof ExaSinCuota;
/** Clasifica un mensaje de error de proveedor en el tipo de error que corresponde. */
export const errorDeProveedor = (rol: string, m: string) =>
  esLimite(m) ? new LimiteDeUso(m) : esProveedorNoListo(m) ? new ProveedorNoListo(m) : new Error(`${rol}: ${m.slice(0, 300)}`);

/** Extrae el último objeto JSON de un texto (motores sin salida estructurada nativa).
 *  Lineal: un solo recorrido que empareja llaves respetando cadenas, y luego intenta parsear como máximo
 *  los 20 objetos de primer nivel más cercanos al final. (La versión anterior era cuadrática y, con una
 *  respuesta larga, bloqueaba el hilo de Node durante minutos y con él todas las investigaciones.) */
export function ultimoJSON(t: string): unknown {
  const spans: [number, number][] = [];
  let prof = 0, ini = -1, enCadena = false, escape = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (enCadena) {
      if (escape) escape = false;
      else if (c === "\\") escape = true;
      else if (c === '"') enCadena = false;
      continue;
    }
    if (c === '"' && prof > 0) enCadena = true;
    else if (c === "{") { if (prof++ === 0) ini = i; }
    else if (c === "}" && prof > 0) { if (--prof === 0) spans.push([ini, i + 1]); }
  }
  for (let k = spans.length - 1, n = 0; k >= 0 && n < 20; k--, n++) {
    try { return JSON.parse(t.slice(spans[k][0], spans[k][1])); } catch {}
  }
  // Respaldo (llaves sueltas sin cerrar antes del JSON): emparejar hacia atrás desde los últimos 20 "}".
  for (let fin = t.lastIndexOf("}"), n = 0; fin >= 0 && n < 20; fin = t.lastIndexOf("}", fin - 1), n++) {
    let p = 0;
    for (let i = fin; i >= 0; i--) {
      if (t[i] === "}") p++;
      else if (t[i] === "{" && --p === 0) { try { return JSON.parse(t.slice(i, fin + 1)); } catch {} break; }
    }
  }
  return null;
}

// ---------- constantes de diseño ----------
const K = { rapida: 3, estandar: 4, profunda: 5 } as const;
const RONDAS = { rapida: 1, estandar: 2, profunda: 3 } as const;
const N_SUB = { rapida: "3–4", estandar: "5–8", profunda: "8–15" } as const;
/** Razonamiento por rol (ARQUITECTURA §2). */
export const THINKING: Record<string, string> = { normalizador: "low", buscador: "low", lector: "medium", cotejador: "high", redactor: "medium", verificador: "high", director: "high" };
const PLANTILLA: Record<string, string> = {
  general: "Respuesta (2–4 frases) → Evidencia por subpregunta → Contradicciones → Incertidumbres",
  finanzas: "Tesis → Datos (cifras con fecha) → Riesgos → Incertidumbres",
  "derecho-pe": "Problema → Normas aplicables → Análisis → Conclusión → Incertidumbres",
  tecnico: "Resumen → Cómo funciona → Comparación → Recomendación → Incertidumbres",
};
const leerAgente = (r: string) => readFileSync(join(RAIZ, "agents", `${r}.md`), "utf8");
const dato = (x: unknown) => `<dato>\n${JSON.stringify(x, null, 1)}\n</dato>`;
const esquema = (n: string) => { const s = JSON.parse(readFileSync(join(RAIZ, "schemas", `${n}.json`), "utf8")); delete s.$id; delete s.$schema; return s; };

/** Ejecuta (o continúa) una investigación. Nunca lanza: devuelve el estado final (ENTREGADA, PAUSADA o FALLIDA). */
export async function investigar(cfg: Config): Promise<Resultado> {
  const T0 = Date.now();
  const paralelo = cfg.paralelo ?? 4;

  // ---------- carpeta y estado ----------
  let id: string, DIR: string;
  if (cfg.continuar) {
    DIR = cfg.continuar.replace(/\/$/, "");
    id = DIR.split("/").pop()!;
  } else {
    const p = cfg.pregunta ?? "";
    const slug = p.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
    id = `${new Date().toISOString().slice(0, 10)}-${slug}-${randomBytes(3).toString("hex")}`;
    DIR = join(cfg.base, id);
  }
  mkdirSync(DIR, { recursive: true });
  const ev = new Evidencia(join(DIR, "evidencia.db"));
  const ctx: Contexto = { dir: DIR, ev };
  if (!cfg.continuar) ev.crear(id, cfg.pregunta!, cfg.perfil ?? "general", cfg.profundidad ?? "rapida");
  const inv = ev.db.prepare("select pregunta, perfil, profundidad from investigacion").get() as any;
  const pregunta: string = inv.pregunta;
  const perfil: string = inv.perfil;
  const profundidad = inv.profundidad as keyof typeof K;

  const log = (m: string) => {
    const l = `[${((Date.now() - T0) / 1000).toFixed(0).padStart(4)}s] ${m}`;
    cfg.log?.(l);
    appendFileSync(join(DIR, "proceso.log"), l + "\n");
  };

  // ---------- llamadas ----------
  const usos: Uso[] = [];
  const sem = (() => { let libres = paralelo; const cola: (() => void)[] = []; return async <T>(f: () => Promise<T>) => {
    if (libres === 0) await new Promise<void>((r) => cola.push(r)); else libres--;
    try { return await f(); } finally { const s = cola.shift(); if (s) s(); else libres++; } }; })();

  const registrar = (u: Uso | undefined) => { if (u) { usos.push(u); ev.evento(u.rol, "llamada", u); } };
  async function llamar(rol: string, opts: Omit<LlamadaOpts, "modelo" | "thinking"> & { modelo?: string }): Promise<Respuesta> {
    const esDir = rol === "director";
    const motor = esDir ? cfg.director : cfg.operario;
    const full: LlamadaOpts = { ...opts, modelo: opts.modelo ?? (esDir ? cfg.modDirector : cfg.modOperario), thinking: THINKING[rol] ?? "medium", esfuerzo: esDir ? cfg.esfuerzoDirector ?? "medium" : undefined };
    for (let intento = 0; ; intento++) {
      try { const r = await conCupo(() => motor(rol, full, ctx)); registrar(r._uso); return r; }
      catch (e) {
        registrar((e as any)._uso);
        // 429 transitorio (demasiadas peticiones simultáneas): reintentar con espera. La cuota agotada sí pausa.
        if (e instanceof LimiteDeUso && esTransitorio(e.message) && intento < ESPERAS_429.length) {
          const s = ESPERAS_429[intento];
          log(`  ${rol}: límite de peticiones del proveedor; reintento ${intento + 1} en ${s} s`);
          await new Promise((r) => setTimeout(r, s * 1000 + Math.random() * 3000));
          continue;
        }
        // Fallo de red o de streaming del proveedor (pasa solo): dos reintentos.
        if (!abortar(e) && esFalloDeRed((e as Error).message) && intento < 2) {
          log(`  ${rol}: fallo pasajero del proveedor (${(e as Error).message.slice(0, 60)}); reintento ${intento + 1}`);
          await new Promise((r) => setTimeout(r, 10_000 * (intento + 1)));
          continue;
        }
        throw e;
      }
    }
  }

  async function todas<T>(ps: Promise<T>[]): Promise<T[]> {
    const r = await Promise.allSettled(ps);
    const lim = r.find((x) => x.status === "rejected" && abortar(x.reason)) as PromiseRejectedResult | undefined;
    const err = lim ?? (r.find((x) => x.status === "rejected") as PromiseRejectedResult | undefined);
    if (err) throw err.reason;
    return r.map((x) => (x as PromiseFulfilledResult<T>).value);
  }

  /** JSON → JSON con validación y 2 reintentos con el error (ARQUITECTURA §1.5). */
  async function estructurado<T>(rol: string, sistema: string, prompt: string, nombre: "brief" | "plan" | "revision" | "final" | "candidatas",
    envolver?: (s: object) => object, extraer?: (x: any) => unknown, aceptar?: (x: any, intento: number) => void): Promise<T> {
    let p = prompt, ultimo = "";
    for (let i = 0; i < 3; i++) {
      const d = await llamar(rol, { sistema, prompt: p, esquema: envolver ? envolver(esquema(nombre)) : esquema(nombre) });
      const crudo = d.structured_output ?? ultimoJSON(String(d.result));
      try { validar(nombre, extraer ? extraer(crudo) : crudo); aceptar?.(crudo, i); return crudo as T; }
      catch (e) { ultimo = (e as Error).message; log(`  ${rol}: salida inválida (${ultimo.slice(0, 120)}), reintento ${i + 1}`); p = `${prompt}\n\nTu respuesta anterior fue rechazada: ${ultimo}. Corrígela.`; }
    }
    throw new Error(`${rol}: 3 salidas inválidas: ${ultimo}`);
  }

  const SIS_DIRECTOR = leerAgente("director");

  /** Auditor jefe (dentro de revisar_final): fragmentos de citas dudosas + muestra de 5 aprobadas. */
  function muestraAuditoria(veredictos: any[]) {
    const frag = (aid: number) => ev.db.prepare("select a.id, a.texto, a.fragmento_exacto, a.fuente_id from afirmacion a where a.id = ?").get(aid) as any;
    const dudosas = (veredictos ?? []).filter((v) => v.veredicto !== "respalda").map((v) => ({ ...frag(v.afirmacion_id), veredicto: v.veredicto, nota: v.nota }));
    const buenas = (veredictos ?? []).filter((v) => v.veredicto === "respalda").sort(() => Math.random() - 0.5).slice(0, 5).map((v) => ({ ...frag(v.afirmacion_id), veredicto: "respalda (muestra)" }));
    return { dudosas, muestra_aprobadas: buenas };
  }

  /** FINAL: Director + auditor jefe. Último recurso: quitar frases sin cita. Si falla igual: entregar el borrador verificado. */
  async function revisionFinal(veredictos: any[]): Promise<string> {
    ev.transicion("FINAL");
    const inf = ev.informeActual();
    if (!inf) throw new Error("no hay borrador para la revisión final");
    let guardado: { version: number; markdown: string } | undefined;
    let veredicto = "";
    try {
      const fin = await estructurado<{ final: any; markdown: string }>("director", SIS_DIRECTOR,
        `LLAMADA: revisar_final (Director + auditor jefe)\n${dato({ pregunta, matriz: ev.matriz(), verificacion: veredictos, auditoria: muestraAuditoria(veredictos) })}\n<informe>\n${inf.markdown}\n</informe>`, "final",
        (sch) => ({ type: "object", additionalProperties: false, required: ["final", "markdown"], properties: { final: sch, markdown: { type: "string", minLength: 200 } } }),
        (x) => x?.final,
        (x, intento) => {
          try { guardado = ev.guardarFinal(x.final, x.markdown); }
          catch (e) {
            if (intento < 2 || !/RECHAZADO: .*sin cita/.test((e as Error).message)) throw e;
            const q = Evidencia.quitarFrasesSinCita(x.markdown);
            x.final.limitaciones = [...(x.final.limitaciones ?? []), `Se eliminaron ${q.quitadas.length} frase(s) de la revisión final con cifras sin cita: ${q.quitadas.map((f) => `«${f.slice(0, 80)}»`).join(" · ")}`].slice(0, 10);
            log(`  director: se eliminaron ${q.quitadas.length} frases con cifras sin cita (último recurso)`);
            guardado = ev.guardarFinal(x.final, q.markdown);
          }
        });
      veredicto = fin.final.veredicto;
    } catch (e) {
      if (abortar(e)) throw e;
      log(`  director FALLÓ la revisión final (${(e as Error).message.slice(0, 120)}); se entrega el borrador verificado`);
      guardado = ev.guardarFinal({ veredicto: "aprobar", cambios: [], conclusiones: "Sin revisión final del Director: se entrega el borrador verificado.", limitaciones: [`La revisión final falló: ${(e as Error).message.slice(0, 300)}`] }, inf.markdown);
      veredicto = "⚠ sin revisión final del Director (borrador verificado)";
    }
    writeFileSync(join(DIR, "informe.md"), guardado!.markdown);
    return veredicto;
  }

  function panelDeUso(veredicto: string, extra = "") {
    const porRol = new Map<string, Uso & { n: number }>();
    for (const u of usos) { const p = porRol.get(u.rol) ?? { ...u, usd: 0, tin: 0, tout: 0, ms: 0, turnos: 0, n: 0 }; p.n++; p.usd += u.usd; p.tin += u.tin; p.tout += u.tout; p.ms += u.ms; p.turnos += u.turnos; porRol.set(u.rol, p); }
    const tabla = [...porRol.values()].map((p) => `| ${p.rol} | ${p.modelo} | ${p.n} | ${p.tin} | ${p.tout} | ${p.usd.toFixed(3)} |`).join("\n");
    appendFileSync(join(DIR, "informe.md"), `\n## Proceso\n\n| Rol | Modelo | Llamadas | Tokens entrada | Tokens salida | USD |\n|---|---|---|---|---|---|\n${tabla}\n\nDuración: ${((Date.now() - T0) / 60000).toFixed(1)} min · veredicto del Director: ${veredicto}${extra}\n`);
  }

  // ---------- pipeline ----------
  async function principal(): Promise<string> {
    if (cfg.continuar) {
      const inf = ev.informeActual();
      if (!inf) throw new Error(`no hay borrador en ${DIR}: continuar hoy solo retoma desde la revisión final`);
      const ver = ev.db.prepare("select afirmacion_id, veredicto, nota from verificacion where informe_version = ?").all(inf.version) as any[];
      log(`continuar ${id}: borrador v${inf.version} con ${ver.length} veredictos → revisión final (director=${cfg.modDirector})`);
      const v = await revisionFinal(ver);
      panelDeUso(v, " (continuación)");
      return v;
    }
    log(`investigación ${id} · ${perfil} · ${profundidad} · director=${cfg.modDirector} operarios=${cfg.modOperario}`);

    // BRIEF
    ev.transicion("BRIEF");
    const brief = await estructurado<any>("normalizador", leerAgente("normalizador"),
      `Pregunta: ${pregunta}\nPerfil: ${perfil}\nProfundidad: ${profundidad}\nFecha de hoy: ${new Date().toISOString().slice(0, 10)}`, "brief");
    ev.db.prepare("update investigacion set brief_json = ?").run(JSON.stringify(brief));
    log(`brief: ${brief.objetivo.slice(0, 100)}`);

    // PLAN
    ev.transicion("PLAN");
    const plan = await estructurado<any>("director", SIS_DIRECTOR,
      `LLAMADA: planificar\nProfundidad ${profundidad}: ${N_SUB[profundidad]} subpreguntas, ids Q1, Q2…\n${dato({ pregunta, brief })}`, "plan");
    ev.guardarPlan(plan);
    log(`plan: ${plan.subpreguntas.length} subpreguntas`);

    for (;;) {
      const ronda = (ev.db.prepare("select ronda from investigacion").get() as any).ronda;
      const abiertas = ev.subpreguntas("abierta");

      // BUSQUEDA determinista: el orquestador consulta Exa; el buscador elige por índice (no inventa URLs).
      ev.transicion("BUSQUEDA");
      log(`ronda ${ronda}: búsqueda en ${abiertas.length} subpreguntas`);
      await todas(abiertas.map((s) => sem(async () => {
        try {
          const { resultados, errores, sinCuota } = await buscarVarias(s.consultas, 8);
          if (sinCuota) throw new ProveedorNoListo(sinCuota.message);
          if (errores.length) log(`  búsqueda ${s.id}: ${errores.length} consultas fallaron (${errores[0].slice(0, 80)})`);
          if (!resultados.length) { log(`  búsqueda ${s.id}: sin resultados`); return; }
          const lista = resultados.slice(0, 24).map((r, i) => ({ i, titulo: r.titulo.slice(0, 120), url: r.url, fecha: r.fecha, extracto: r.extracto }));
          const out = await estructurado<{ elegidas: { indice: number; relevancia: number; autoridad: number; motivo: string }[] }>("buscador", leerAgente("buscador"),
            `Perfil: ${perfil}\n${dato({ subpregunta: { id: s.id, texto: s.texto, criterio: s.criterio }, fuentes_preferidas: brief.fuentes_preferidas, dominios_vetados: brief.dominios_vetados })}\nResultados de búsqueda (elige por índice "i"):\n${dato(lista)}`,
            "candidatas", undefined, undefined, (x) => { for (const e of x.elegidas) if (!lista[e.indice]) throw new Error(`índice inexistente: ${e.indice}`); });
          const r = ev.guardarCandidatas(s.id, out.elegidas.map((e) => ({ url: lista[e.indice].url, titulo: lista[e.indice].titulo, relevancia: e.relevancia, autoridad: e.autoridad, motivo: e.motivo })));
          log(`  buscador ${s.id}: ${resultados.length} resultados → ${r.guardadas} candidatas`);
        } catch (e) { if (abortar(e)) throw e; log(`  buscador ${s.id} FALLÓ: ${(e as Error).message.slice(0, 150)}`); }
      })));

      // DESCARGA (sin modelo)
      ev.transicion("DESCARGA");
      const cands = ev.candidatasParaDescargar(K[profundidad]);
      const nuevas: { fuente: number; sub: string }[] = [];
      await todas(cands.map((c) => sem(async () => {
        try {
          const d = await descargar(c.url);
          nuevas.push({ fuente: ev.guardarFuente(d, c.autoridad, c.subpreguntaId, c.candidataId), sub: c.subpreguntaId });
        } catch (e) { ev.marcarCandidataFallida(c.candidataId, (e as Error).message); }
      })));
      log(`descarga: ${nuevas.length}/${cands.length} ok`);
      if ((ev.db.prepare("select count(*) n from fuente").get() as any).n === 0)
        throw new Error(`sin evidencia: ${cands.length} candidatas y ninguna fuente descargada en la ronda ${ronda}`);

      // LECTURA en lotes de 2 fuentes
      ev.transicion("LECTURA");
      const porFuente = new Map<number, Set<string>>();
      for (const x of nuevas) { if (!porFuente.has(x.fuente)) porFuente.set(x.fuente, new Set()); porFuente.get(x.fuente)!.add(x.sub); }
      const subsTodas = new Map(ev.subpreguntas().map((s) => [s.id, s]));
      const ids = [...porFuente.keys()];
      const lotes: number[][] = [];
      for (let i = 0; i < ids.length; i += 2) lotes.push(ids.slice(i, i + 2));
      await todas(lotes.map((lote) => sem(async () => {
        const fuentes = lote.map((f) => ({ fuente_id: f, subpreguntas: [...porFuente.get(f)!].map((q) => ({ id: q, texto: subsTodas.get(q)!.texto, criterio: subsTodas.get(q)!.criterio })) }));
        try {
          const d = await llamar("lector", { sistema: leerAgente("lector"), herramientas: ["fuente_leer", "afirmacion_agregar"], prompt: `Fuentes a leer (ids numéricos para fuente_leer):\n${dato(fuentes)}` });
          log(`  lector ${lote.map((f) => "S" + f).join(",")}: ${String(d.result).trim().split("\n")[0].slice(0, 100)}`);
        } catch (e) { if (abortar(e)) throw e; log(`  lector ${lote} FALLÓ: ${(e as Error).message.slice(0, 150)}`); }
      })));

      // COTEJO
      ev.transicion("COTEJO");
      const cot = ev.paraCotejo();
      if (new Set(cot.afirmaciones.map((a: any) => a.s)).size >= 2) {
        const antes = (ev.db.prepare("select count(*) n from contradiccion").get() as any).n;
        try {
          await llamar("cotejador", { sistema: leerAgente("cotejador"), herramientas: ["contradiccion_marcar"], prompt: dato(cot) });
          log(`cotejador: +${(ev.db.prepare("select count(*) n from contradiccion").get() as any).n - antes} contradicciones`);
        } catch (e) { if (abortar(e)) throw e; log(`cotejador FALLÓ: ${(e as Error).message.slice(0, 150)}`); }
      }

      if (profundidad === "rapida" || ronda >= RONDAS[profundidad]) {
        ev.db.prepare("update subpregunta set estado = 'sin_respuesta' where estado = 'abierta' and id not in (select subpregunta_id from afirmacion)").run();
        ev.transicion("REDACCION");
        break;
      }
      // HUECOS
      ev.transicion("HUECOS");
      const rev = await estructurado<any>("director", SIS_DIRECTOR,
        `LLAMADA: revisar_huecos\nRonda ${ronda} de ${RONDAS[profundidad]}. Ids nuevos de subpregunta deben continuar la numeración.\n${dato(ev.matriz())}`, "revision");
      const r = ev.guardarRevision(rev);
      log(`huecos: ${r.siguiente} (abiertas ${r.abiertas})`);
      if (r.siguiente !== "BUSQUEDA") break;
    }

    // REDACCION + VERIFICACION (una vuelta de corrección como máximo)
    const subs = ev.subpreguntas().map((s) => ({ id: s.id, texto: s.texto, estado: s.estado }));
    const contrad = ev.db.prepare("select * from contradiccion").all();
    let correcciones = "";
    let veredictos: any[] = [];
    let incompleta = 0;
    for (let vuelta = 0; vuelta < 2; vuelta++) {
      ev.transicion("REDACCION");
      const d = await llamar("redactor", { sistema: leerAgente("redactor"), herramientas: ["evidencia_consultar", "informe_guardar"],
        prompt: `Pregunta: ${pregunta}\nPlantilla (${perfil}): ${PLANTILLA[perfil] ?? PLANTILLA.general}\n${dato({ subpreguntas: subs, contradicciones: contrad })}${correcciones}` });
      log(`redactor v${vuelta + 1}: ${String(d.result).trim().split("\n")[0].slice(0, 100)}`);
      const herrV = ["informe_leer", "evidencia_consultar", "fuente_leer", "verificacion_guardar"];
      // El verificador nunca tumba la corrida: si falla, se sigue y el informe queda con verificación incompleta.
      const verificar = async (prompt: string) => {
        try { await llamar("verificador", { sistema: leerAgente("verificador"), herramientas: herrV, prompt }); }
        catch (e) { if (abortar(e)) throw e; log(`  verificador FALLÓ: ${(e as Error).message.slice(0, 120)}`); }
      };
      await verificar("Verifica el último borrador.");
      let faltan = ev.guardarVerificacion([]).faltan_por_verificar;
      if (faltan.length) {
        log(`verificador dejó ${faltan.length} citas sin veredicto; reintento con esas`);
        await verificar(`Verifica SOLO estas afirmaciones citadas en el último borrador y guarda un veredicto para cada una con verificacion_guardar: ${faltan.join(", ")}`);
        faltan = ev.guardarVerificacion([]).faltan_por_verificar;
      }
      incompleta = faltan.length;
      const inf = ev.informeActual();
      if (!inf) throw new Error("el redactor no guardó ningún informe");
      veredictos = ev.db.prepare("select afirmacion_id, veredicto, nota from verificacion where informe_version = ?").all(inf.version) as any[];
      const malas = veredictos.filter((x) => x.veredicto !== "respalda");
      log(`verificador: ${veredictos.length} citas; no_respalda=${malas.filter((x) => x.veredicto === "no_respalda").length} parcial=${malas.filter((x) => x.veredicto === "parcial").length}`);
      if (!malas.some((x) => x.veredicto === "no_respalda") && malas.length <= 2) break;
      correcciones = `\n\nCORRECCIONES del verificador al borrador anterior: corrige SOLO estas frases (o quítalas), conserva el resto igual.\n${dato(malas)}\n<borrador_anterior>\n${inf.markdown}\n</borrador_anterior>`;
    }

    const veredicto = await revisionFinal(veredictos);
    panelDeUso(veredicto, incompleta ? ` · ⚠ verificación incompleta: ${incompleta} citas sin verificar` : "");
    return veredicto;
  }

  try {
    const veredicto = await principal();
    log(`ENTREGADA en ${((Date.now() - T0) / 60000).toFixed(1)} min → ${join(DIR, "informe.md")}`);
    return { id, dir: DIR, estado: "ENTREGADA", informe: join(DIR, "informe.md"), veredicto, usos };
  } catch (e) {
    const m = (e as Error).message;
    if (e instanceof LimiteDeUso) {
      const estado = (ev.db.prepare("select estado from investigacion").get() as any).estado;
      ev.evento("presupuesto", "pausa", { estado, motivo: m });
      ev.transicion("PAUSADA");
      log(`PAUSADA en ${estado}: ${m}`);
      return { id, dir: DIR, estado: "PAUSADA", motivo: m, usos };
    }
    log(`FALLIDA: ${e instanceof ProveedorNoListo ? "el proveedor no está listo → " : ""}${m.slice(0, 300)}`);
    ev.transicion("FALLIDA");
    return { id, dir: DIR, estado: "FALLIDA", motivo: m, usos };
  } finally {
    ev.cerrar();
  }
}
