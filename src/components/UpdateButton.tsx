// Botón de actualización: compara esta app con el repositorio de GitHub. Si hay cambios dice
// "Actualización pendiente" (resaltado) y al pulsarlo descarga, recompila y reinicia la app;
// si está al día dice "Actualizado" con un color normal.
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { listen } from "@tauri-apps/api/event";
import { ask } from "@tauri-apps/plugin-dialog";
import { AlertCircle, CheckCircle2, Download, Loader2 } from "lucide-react";
import { api, errorMessage, type UpdateFinished, type UpdateProgress } from "../lib/api";
import { plural } from "../lib/format";

const CHECK_EVERY_MS = 15 * 60_000;

export function UpdateButton() {
  const qc = useQueryClient();
  const status = useQuery({
    queryKey: ["update"],
    queryFn: api.updateStatus,
    refetchInterval: CHECK_EVERY_MS,
    refetchOnWindowFocus: false,
    staleTime: 60_000,
  });
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [failure, setFailure] = useState<UpdateFinished | null>(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    const un = [
      listen<UpdateProgress>("update-progress", (e) => {
        setFailure(null);
        setProgress(e.payload);
      }),
      listen<UpdateFinished>("update-finished", (e) => {
        if (e.payload.ok) {
          setProgress({ step: "restart", label: "Reiniciando", index: 1, total: 1 });
        } else {
          setProgress(null);
          setFailure(e.payload);
          qc.invalidateQueries({ queryKey: ["update"] });
        }
      }),
    ];
    return () => un.forEach((p) => p.then((f) => f()));
  }, [qc]);

  const s = status.data;
  const updating = starting || progress !== null || s?.updating;

  const start = async () => {
    if (!s) return;
    if (s.blocker) {
      setFailure({ ok: false, message: s.blocker });
      return;
    }
    const n = s.behind ?? s.changes.length;
    const ok = await ask(
      `${n > 0 ? `Hay ${plural(n, "cambio", "cambios")} nuevos en GitHub.` : "La app no está igual que GitHub."} ` +
        "Se descargarán, se recompilarán el CLI y la app (1–3 minutos) y la app se reiniciará sola.",
      { title: "¿Actualizar Banco de Skills?", okLabel: "Actualizar", cancelLabel: "Ahora no" },
    );
    if (!ok) return;
    setFailure(null);
    setStarting(true);
    try {
      await api.updateApply();
    } catch (e) {
      setFailure({ ok: false, message: errorMessage(e) });
    } finally {
      setStarting(false);
    }
  };

  const base = "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition";

  let button;
  if (updating) {
    button = (
      <div className={`${base} bg-brand-600 text-white`}>
        <Loader2 className="size-3.5 shrink-0 animate-spin" />
        <span className="flex-1 truncate">
          {progress ? `${progress.label}…` : "Actualizando…"}
        </span>
        {progress && progress.total > 1 && (
          <span className="tabular-nums opacity-80">
            {progress.index}/{progress.total}
          </span>
        )}
      </div>
    );
  } else if (status.isLoading || status.isFetching) {
    button = (
      <div className={`${base} text-zinc-500`}>
        <Loader2 className="size-3.5 shrink-0 animate-spin" /> Buscando actualizaciones…
      </div>
    );
  } else if (s?.state === "pending") {
    const n = s.behind ?? s.changes.length;
    button = (
      <button
        type="button"
        onClick={start}
        className={`${base} bg-brand-600 text-white shadow-xs hover:bg-brand-700`}
        title={[`Tu versión: ${s.current} · GitHub: ${s.latest}`, ...s.changes.map((c) => `• ${c}`)].join("\n")}
      >
        <Download className="size-3.5 shrink-0" />
        <span className="flex-1 truncate">Actualización pendiente</span>
        {n > 0 && <span className="rounded bg-white/20 px-1.5 tabular-nums">{n}</span>}
      </button>
    );
  } else if (s?.state === "up_to_date") {
    button = (
      <button
        type="button"
        onClick={() => status.refetch()}
        className={`${base} text-zinc-500 hover:bg-zinc-200/60 dark:hover:bg-zinc-800`}
        title={`Versión ${s.current}, igual que GitHub. Clic para comprobar de nuevo.`}
      >
        <CheckCircle2 className="size-3.5 shrink-0 text-emerald-500" />
        <span className="flex-1">Actualizado</span>
        <span className="font-mono text-[10px] text-zinc-400">{s.current}</span>
      </button>
    );
  } else {
    button = (
      <button
        type="button"
        onClick={() => status.refetch()}
        className={`${base} text-zinc-500 hover:bg-zinc-200/60 dark:hover:bg-zinc-800`}
        title={`${s?.message ?? (status.error ? errorMessage(status.error) : "")}\nClic para reintentar.`}
      >
        <AlertCircle className="size-3.5 shrink-0 text-zinc-400" />
        <span className="flex-1 truncate">No se pudo comprobar</span>
      </button>
    );
  }

  return (
    <div className="space-y-1">
      {button}
      {failure && (
        <div className="rounded-lg bg-red-50 p-2 text-[11px] text-red-700 dark:bg-red-500/10 dark:text-red-300">
          <p className="max-h-32 overflow-y-auto whitespace-pre-wrap">{failure.message}</p>
          {failure.log && (
            <button type="button" className="mt-1 underline" onClick={() => api.openPath(failure.log!)}>
              Ver registro completo
            </button>
          )}
        </div>
      )}
    </div>
  );
}
