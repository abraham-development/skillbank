// Vista previa en el navegador (solo `pnpm dev` fuera de Tauri): simula los comandos del
// backend con datos de ejemplo generados con el CLI real (fixtures.json). No se incluye en
// la app compilada: main.tsx solo lo importa en desarrollo y sin Tauri.
import { mockIPC } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import fixtures from "./fixtures.json";

type Fixtures = typeof fixtures & { details: Record<string, Record<string, unknown> & { _files: Record<string, string | null> }> };
const fx = fixtures as unknown as Fixtures;

function fold(s: string) {
  return s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

// Estado simulado de los agentes (se reinicia al recargar).
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const agentState: Record<string, Record<string, unknown>> = {
  claude: {
    agent: "claude", name: "Claude Code", present: true, guide: "current", state: "connected",
    connected_at: minutesAgo(60 * 26), last_seen: minutesAgo(3), last_command: "push", last_skill: "revisar-prs",
    last_project: "/home/usuario/Proyectos/web-app", count: 14, skill_count: 6,
    project_dir: ".claude/skills", global_dir: "/home/usuario/.claude/skills",
  },
  cursor: {
    agent: "cursor", name: "Cursor", present: true, guide: "current", state: "ready", count: 0, skill_count: 2,
    project_dir: ".cursor/skills", global_dir: "/home/usuario/.cursor/skills",
  },
  antigravity: {
    agent: "antigravity", name: "Antigravity", present: false, guide: "missing", state: "not_installed", count: 0, skill_count: 0,
    project_dir: ".agents/skills", global_dir: "/home/usuario/.gemini/config/skills",
  },
  grokbot: {
    agent: "grokbot", name: "Grok Bot", present: true, guide: "missing", state: "needs_guide", count: 0, skill_count: 3,
    project_dir: "~/agent-data/workflows", global_dir: "/home/usuario/agent-data/workflows",
  },
};
// Estado simulado de la actualización: GitHub tiene 2 cambios nuevos.
const updateState: Record<string, unknown> = {
  state: "pending", current: "4251932", latest: "c173128", behind: 2, updating: false,
  changes: ["Añadir Grok Bot como agente del banco", "Quitar etiquetas y el filtro «Con avisos»"],
  source_dir: "/home/usuario/Proyectos/Banco de Skills",
};
// Tras "actualizar" la vista previa recarga como haría la app al reiniciarse.
if (sessionStorage.getItem("vista-previa-actualizada")) {
  Object.assign(updateState, { state: "up_to_date", current: "c173128", changes: [], behind: 0 });
}
const activity = [
  { at: minutesAgo(3), agent: "claude", command: "push", skill: "revisar-prs", project: "/home/usuario/Proyectos/web-app", ok: true },
  { at: minutesAgo(40), agent: "claude", command: "pull", skill: "extraer-pdf", project: "/home/usuario/Proyectos/api", ok: true },
  { at: minutesAgo(41), agent: "claude", command: "search", project: "/home/usuario/Proyectos/api", ok: true },
  { at: minutesAgo(60 * 26), agent: "claude", command: "connect", project: "/home/usuario/Proyectos/web-app", ok: true },
];

const PRIMARY: Record<string, { project: string; global: string; readsProject: string[]; readsGlobal: string[] }> = {
  claude: { project: ".claude/skills", global: "~/.claude/skills", readsProject: [], readsGlobal: [] },
  cursor: {
    project: ".cursor/skills", global: "~/.cursor/skills",
    readsProject: [".agents/skills", ".claude/skills"], readsGlobal: ["~/.claude/skills"],
  },
  antigravity: { project: ".agents/skills", global: "~/.gemini/config/skills", readsProject: [], readsGlobal: [] },
  grokbot: {
    project: "~/agent-data/workflows", global: "~/agent-data/workflows", readsProject: [], readsGlobal: [],
  },
};

function expandDir(d: string, scope: string, project: string | null): string {
  if (d.startsWith("~/")) return `/home/usuario/${d.slice(2)}`;
  if (d.startsWith("/")) return d;
  const base = scope === "global" ? "/home/usuario" : (project ?? "");
  return `${base}/${d}`;
}

function simulatePreview(name: string, scope: string, project: string | null, agents: string[]) {
  const reads = (a: string) =>
    scope === "global" ? [PRIMARY[a].global, ...PRIMARY[a].readsGlobal] : [PRIMARY[a].project, ...PRIMARY[a].readsProject];
  const candidates = [...new Set(agents.map((a) => (scope === "global" ? PRIMARY[a].global : PRIMARY[a].project)))];
  // Igual que plan_destinations del núcleo: el menor subconjunto de carpetas que cubra a todos.
  let dirs = candidates;
  search: for (let size = 1; size <= candidates.length; size++) {
    for (let mask = 0; mask < 1 << candidates.length; mask++) {
      const pick = candidates.filter((_, i) => mask & (1 << i));
      if (pick.length !== size) continue;
      if (agents.every((a) => pick.some((d) => reads(a).includes(d)))) {
        dirs = pick;
        break search;
      }
    }
  }
  const destinations = dirs.map((d) => ({
    dir: expandDir(d, scope, project),
    agents: agents.filter((a) => reads(a).includes(d)),
  }));
  const existing = fx.installs.filter((i) => i.skill === name).map((i) => i.path);
  const items = destinations.map((d) => {
    const path = `${d.dir}/${name}`;
    return { skill: name, path, agents: d.agents, action: existing.includes(path) ? "unchanged" : "installed", bank_hash: "" };
  });
  const duplicated_for = agents
    .filter((a) => destinations.filter((d) => d.agents.includes(a as never)).length > 1)
    .map((a) => (agentState[a].name as string));
  return { scope, project_root: project, agents, agent_source: "explicit", destinations, items, warnings: [], dry_run: true, conflicts: false, duplicated_for };
}

export function installMock() {
  mockIPC(
    (cmd, args) => {
      const a = (args ?? {}) as Record<string, string | null>;
      switch (cmd) {
        case "app_info":
          return fx.app;
        case "bank_list":
          return fx.list;
        case "installs_list":
          return a.skill ? fx.installs.filter((i) => i.skill === a.skill) : fx.installs;
        case "bank_search": {
          const terms = fold(a.query ?? "").split(/\s+/).filter(Boolean);
          return fx.list
            .filter((s) => {
              const d = fx.details[s.name];
              const hay = fold(`${s.name} ${s.description ?? ""} ${String(d?.body ?? "")}`);
              return terms.every((t) => hay.includes(t));
            })
            .map((s) => ({ name: s.name, description: s.description, score: 1, matched_in: ["description"] }));
        }
        case "skill_detail": {
          const d = fx.details[a.name ?? ""];
          if (!d) throw { kind: "NOT_FOUND", message: `La skill '${a.name}' no está en el banco.` };
          return d;
        }
        case "skill_read_file": {
          const text = fx.details[a.name ?? ""]?._files[a.path ?? ""] ?? null;
          return { path: a.path, size: text?.length ?? 0, text, binary: text === null };
        }
        case "open_path":
          console.info("[vista previa] abrir carpeta:", a.path);
          return null;
        case "update_status":
          return updateState;
        case "update_apply": {
          const steps = ["Descargando cambios de GitHub", "Revisando dependencias", "Compilando el CLI", "Compilando la app (1–3 min)"];
          steps.forEach((label, i) =>
            setTimeout(() => emit("update-progress", { step: String(i), label, index: i + 1, total: steps.length + 1 }), i * 1200),
          );
          setTimeout(() => {
            Object.assign(updateState, { state: "up_to_date", current: updateState.latest, changes: [], behind: 0 });
            emit("update-finished", { ok: true, message: "Actualizado. Reiniciando…" });
            sessionStorage.setItem("vista-previa-actualizada", "1");
            setTimeout(() => location.reload(), 1200);
          }, steps.length * 1200);
          return null;
        }
        case "agents_status":
          return Object.values(agentState);
        case "activity_list":
          return activity;
        case "agent_install_guide":
          Object.assign(agentState[a.agent ?? ""], { guide: "current", state: "ready" });
          return [];
        case "agent_disconnect":
          Object.assign(agentState[a.agent ?? ""], { guide: "missing", state: "needs_guide", connected_at: undefined, last_seen: undefined });
          return { removed: [], forgotten: true, still_shared_with: [] };
        case "recent_projects":
          return ["/home/usuario/Proyectos/web-app", "/home/usuario/Proyectos/api"];
        case "install_preview": {
          const b = args as unknown as { name: string; scope: string; project: string | null; agents: string[] };
          return simulatePreview(b.name, b.scope, b.project, b.agents);
        }
        case "install_apply": {
          const b = args as unknown as { name: string; scope: string; project: string | null; agents: string[] };
          return { ...simulatePreview(b.name, b.scope, b.project, b.agents), dry_run: false };
        }
        case "plugin:dialog|open":
          return "/home/usuario/Proyectos/nuevo-proyecto";
        case "plugin:dialog|message": {
          // `ask` devuelve true si la respuesta es el botón de aceptar: la vista previa siempre acepta.
          const b = (args as { buttons?: unknown }).buttons;
          return b && typeof b === "object" ? (Object.values(b).flat()[0] as string) : "Yes";
        }
        default:
          throw { kind: "ERROR", message: `Comando no simulado: ${cmd}` };
      }
    },
    { shouldMockEvents: true },
  );
}
