// Motor SDK (fase 3, ARQUITECTURA §1.4): cada operario es una sesión del SDK de pi EN EL MISMO PROCESO.
// - Sin herramientas integradas (allowlist = solo las del rol), sin extensiones, skills ni archivos de contexto.
// - Las herramientas de evidencia se pasan como customTools y operan sobre la MISMA instancia de Evidencia
//   que el orquestador (ctx.ev): sin servidor MCP ni segundo proceso.
// Solo funciona dentro de pi (importa el SDK que pi expone a sus extensiones).
import { createAgentSession, createExtensionRuntime, ModelRuntime, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import { herramientasOperario, POR_ROL, desenvolver } from "../evidencia/herramientas.ts";
import { validarArgumentos } from "../comun/validar.ts";
import { errorDeProveedor, ultimoJSON, type Motor } from "./pipeline.ts";
import { resumirMensajes } from "./motores.ts";

let runtime: Promise<any> | null = null;
const modelos = () => (runtime ??= ModelRuntime.create()); // credenciales normales de pi (~/.pi/agent/auth.json)

function cargador(sistema: string) {
  return {
    getExtensions: () => ({ extensions: [], errors: [], runtime: createExtensionRuntime() }),
    getSkills: () => ({ skills: [], diagnostics: [] }),
    getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }),
    getAgentsFiles: () => ({ agentsFiles: [] }),
    getSystemPrompt: () => sistema,
    getSystemPromptSource: () => undefined,
    getAppendSystemPrompt: () => [],
    getAppendSystemPromptSources: () => [],
    extendResources: () => {},
    reload: async () => {},
  };
}

export const motorSdk: Motor = async (rol, opts, ctx) => {
  const t0 = Date.now();
  const rt = await modelos();
  const [prov, ...resto] = opts.modelo.split("/");
  const model = rt.getModel(prov, resto.join("/"));
  if (!model) throw errorDeProveedor(rol, `modelo no encontrado en pi: ${opts.modelo}`);

  const nombres = (opts.herramientas ?? []).filter((n) => (POR_ROL[rol] ?? []).includes(n));
  const todas = herramientasOperario(() => ctx.ev);
  const customTools = nombres.map((nombre) => {
    const h = todas[nombre];
    return {
      name: nombre, label: nombre, description: h.description, parameters: h.inputSchema,
      prepareArguments: (a: unknown) => desenvolver(h.inputSchema, a ?? {}),
      async execute(_id: string, params: any) {
        validarArgumentos(nombre, h.inputSchema, params);
        return { content: [{ type: "text", text: await h.run(params) }], details: {} };
      },
    };
  });

  const { session } = await createAgentSession({
    cwd: ctx.dir,
    model,
    thinkingLevel: (opts.thinking ?? "medium") as any,
    modelRuntime: rt,
    resourceLoader: cargador(opts.sistema) as any,
    customTools: customTools as any,
    ...(nombres.length ? { tools: nombres } : { noTools: "all" as const }),
    sessionManager: SessionManager.inMemory(ctx.dir),
    settingsManager: SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: true, maxRetries: 2 } } as any),
  });
  try {
    const prompt = opts.esquema
      ? `${opts.prompt}\n\nResponde SOLO con un objeto JSON que cumpla este esquema (sin texto adicional):\n${JSON.stringify(opts.esquema)}`
      : opts.prompt;
    await session.prompt(prompt);
    const r = resumirMensajes((session.messages as any[]).filter((m) => m.role === "assistant"), rol, opts.modelo, t0);
    if (r.error || !r.texto) throw Object.assign(errorDeProveedor(rol, r.error || "respuesta vacía"), { _uso: r.uso });
    return { result: r.texto, structured_output: opts.esquema ? ultimoJSON(r.texto) : undefined, num_turns: r.uso.turnos, _uso: r.uso };
  } finally {
    session.dispose();
  }
};
