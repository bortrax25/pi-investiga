// Adaptador de SIMULACIÓN: expone el núcleo de evidencia como servidor MCP (stdio)
// para probar el pipeline dentro de Claude Code con subagentes Haiku.
// En producción estas mismas funciones se registran como herramientas de pi.
import { createInterface } from "node:readline";
import { mkdirSync, readFileSync, writeFileSync, existsSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { Evidencia } from "../evidencia/db.ts";
import { descargar } from "../web/descargar.ts";
import { validar, validarArgumentos } from "../comun/validar.ts";
import { herramientasOperario, POR_ROL, desenvolver, type Herramienta } from "../evidencia/herramientas.ts";

const RAIZ = join(import.meta.dirname, "..", "..", "investigaciones");
const ACTUAL = join(RAIZ, ".actual");
let ev: Evidencia | null = null;
let dirActual = "";

function abrir(): Evidencia {
  if (ev) return ev;
  // Cada corrida pasa su carpeta por INVESTIGACION_DIR (corridas simultáneas); .actual queda solo como respaldo manual.
  if (process.env.INVESTIGACION_DIR) dirActual = process.env.INVESTIGACION_DIR;
  else if (existsSync(ACTUAL)) dirActual = readFileSync(ACTUAL, "utf8").trim();
  else throw new Error("no hay investigación activa (falta INVESTIGACION_DIR)");
  ev = new Evidencia(join(dirActual, "evidencia.db"));
  return ev;
}
const dato = (x: unknown) => `<dato>\n${JSON.stringify(x, null, 1)}\n</dato>`;

type Tool = Herramienta;
const obj = (properties: any, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });
const S = { type: "string" }, I = { type: "integer" };

const tools: Record<string, Tool> = {
  // ---- Director / orquestador ----
  investigacion_crear: {
    description: "DIRECTOR. Crea una investigación nueva y la deja activa. Devuelve su id y carpeta.",
    inputSchema: obj({ pregunta: S, perfil: { enum: ["finanzas", "derecho-pe", "tecnico", "general"] }, profundidad: { enum: ["rapida", "estandar", "profunda"] }, brief: { type: "object", description: "JSON que cumple schemas/brief.json" } }, ["pregunta", "perfil", "profundidad", "brief"]),
    run: (a) => {
      const brief = validar("brief", a.brief);
      const slug = a.pregunta.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/-$/, "");
      const id = `${new Date().toISOString().slice(0, 10)}-${slug}-${Date.now().toString(36).slice(-4)}`;
      const dir = join(RAIZ, id);
      mkdirSync(dir, { recursive: true });
      writeFileSync(ACTUAL, dir);
      ev?.cerrar(); ev = null;
      const e = abrir();
      e.crear(id, a.pregunta, a.perfil, a.profundidad);
      e.db.prepare("update investigacion set brief_json = ?").run(JSON.stringify(brief));
      e.transicion("PLAN");
      return `ok id=${id} dir=${dir}`;
    },
  },
  plan_guardar: {
    description: "DIRECTOR. Guarda el plan (JSON que cumple schemas/plan.json). Rechaza con el error si no cumple.",
    inputSchema: obj({ plan: { type: "object" } }, ["plan"]),
    run: (a) => `ok ${abrir().guardarPlan(a.plan)} subpreguntas; estado BUSQUEDA`,
  },
  subpreguntas_listar: {
    description: "DIRECTOR. Lista subpreguntas abiertas con sus consultas, para repartir a los buscadores.",
    inputSchema: obj({}),
    run: () => dato(abrir().subpreguntas("abierta")),
  },
  fuentes_descargar: {
    description: "DIRECTOR. Paso determinista sin modelo: elige las K mejores candidatas pendientes por subpregunta, las descarga y guarda su texto normalizado. Devuelve fuentes listas para los lectores.",
    inputSchema: obj({ k: { type: "integer", minimum: 1, maximum: 8 } }, ["k"]),
    run: async (a) => {
      const e = abrir();
      e.transicion("DESCARGA");
      const cands = e.candidatasParaDescargar(a.k);
      const res: any[] = [];
      for (let i = 0; i < cands.length; i += 4) {
        await Promise.all(cands.slice(i, i + 4).map(async (c) => {
          try {
            const d = await descargar(c.url);
            const id = e.guardarFuente(d, c.autoridad, c.subpreguntaId, c.candidataId);
            res.push({ subpregunta: c.subpreguntaId, fuente_id: id, url: c.url, caracteres: d.texto.length });
          } catch (err) {
            e.marcarCandidataFallida(c.candidataId, String((err as Error).message));
            res.push({ subpregunta: c.subpreguntaId, url: c.url, error: (err as Error).message });
          }
        }));
      }
      e.evento("web", "herramienta", { descargadas: res.filter((r) => r.fuente_id).length, fallidas: res.filter((r) => r.error).length });
      e.transicion("LECTURA");
      return dato(res);
    },
  },
  fuentes_listar: {
    description: "DIRECTOR. Lista las fuentes guardadas (id, título, autoridad, subpreguntas).",
    inputSchema: obj({}),
    run: () => dato(abrir().fuentes()),
  },
  evidencia_matriz: {
    description: "DIRECTOR. Matriz compacta subpregunta × afirmaciones × contradicciones (schemas/matriz.json). Nunca incluye texto de páginas.",
    inputSchema: obj({}),
    run: () => dato(abrir().matriz()),
  },
  revision_guardar: {
    description: "DIRECTOR. Guarda la revisión de huecos (schemas/revision.json) y decide la transición.",
    inputSchema: obj({ revision: { type: "object" } }, ["revision"]),
    run: (a) => dato(abrir().guardarRevision(a.revision)),
  },
  final_guardar: {
    description: "DIRECTOR. Guarda la revisión final (schemas/final.json) y el markdown final con citas [A#]; exporta informe.md con citas [S#] y lista de fuentes.",
    inputSchema: obj({ final: { type: "object" }, markdown: S }, ["final", "markdown"]),
    run: (a) => {
      const e = abrir();
      const r = e.guardarFinal(a.final, a.markdown);
      writeFileSync(join(dirActual, "informe.md"), r.markdown);
      return `ok informe.md en ${dirActual}`;
    },
  },

  // ---- Operarios: definidos una sola vez en src/evidencia/herramientas.ts (los comparte la extensión de pi) ----
  ...herramientasOperario(abrir),
};

// Aislamiento por rol: cada proceso operario solo VE sus herramientas (ARQUITECTURA §2).
const ROL = process.env.ROL;
if (ROL) {
  if (!POR_ROL[ROL]) throw new Error(`rol desconocido: ${ROL}`);
  for (const k of Object.keys(tools)) if (!POR_ROL[ROL].includes(k)) delete tools[k];
}

function log(linea: unknown) {
  try { if (dirActual) appendFileSync(join(dirActual, "mcp.log"), JSON.stringify(linea) + "\n"); } catch {}
}

const rl = createInterface({ input: process.stdin });
const enviar = (m: unknown) => process.stdout.write(JSON.stringify(m) + "\n");
rl.on("line", async (line) => {
  let msg: any;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.id === undefined) return; // notificación
  try {
    let result: unknown;
    switch (msg.method) {
      case "initialize":
        result = { protocolVersion: msg.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "evidencia", version: "0.0.1" } };
        break;
      case "ping": result = {}; break;
      case "tools/list":
        result = { tools: Object.entries(tools).map(([name, t]) => ({ name, description: t.description, inputSchema: t.inputSchema })) };
        break;
      case "tools/call": {
        const t = tools[msg.params?.name];
        if (!t) throw new Error(`herramienta desconocida: ${msg.params?.name}`);
        const t0 = Date.now();
        try {
          const args = desenvolver(t.inputSchema, msg.params.arguments ?? {});
          validarArgumentos(msg.params.name, t.inputSchema, args); // contrato de la herramienta, antes de tocar la BD
          const text = await t.run(args);
          log({ ts: new Date().toISOString(), tool: msg.params.name, ms: Date.now() - t0, ok: true });
          result = { content: [{ type: "text", text }] };
        } catch (e) {
          const args = msg.params.arguments ?? {};
          log({ ts: new Date().toISOString(), tool: msg.params.name, ms: Date.now() - t0, ok: false, error: (e as Error).message, rol: ROL, args: JSON.stringify(args).slice(0, 400) });
          result = { content: [{ type: "text", text: `ERROR: ${(e as Error).message}` }], isError: true };
        }
        break;
      }
      default:
        enviar({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "método no soportado" } });
        return;
    }
    enviar({ jsonrpc: "2.0", id: msg.id, result });
  } catch (e) {
    enviar({ jsonrpc: "2.0", id: msg.id, error: { code: -32603, message: (e as Error).message } });
  }
});
