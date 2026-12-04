//! Actualización de la app desde el repositorio de GitHub.
//!
//! Al compilar, `build.rs` graba el commit y la carpeta del código. La app compara ese commit con
//! `origin/main`: si son distintos hay una actualización pendiente. Actualizar es lo mismo que haría
//! una persona en la terminal: `git pull --ff-only`, reinstalar el CLI y la app con los scripts del
//! repositorio, y reiniciar. Nunca descarta cambios locales: si los hay, no actualiza y lo explica.

use serde::Serialize;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

/// Commit del que se compiló esta app (vacío si se compiló fuera de git).
pub const BUILT_COMMIT: &str = env!("SKILLBANK_GIT_COMMIT");
/// Carpeta del código fuente en esta máquina.
pub const SOURCE_DIR: &str = env!("SKILLBANK_SOURCE_DIR");
const REMOTE: &str = "origin";
const BRANCH: &str = "main";

static UPDATING: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum UpdateState {
    /// Igual que GitHub (o más nueva: hay commits locales sin subir).
    UpToDate,
    /// GitHub tiene una versión distinta de la que corre.
    Pending,
    /// No se pudo comprobar (sin red, sin código fuente…).
    Unknown,
}

#[derive(Debug, Clone, Serialize)]
pub struct UpdateStatus {
    pub state: UpdateState,
    /// Commit de esta app (corto).
    pub current: String,
    /// Commit de `origin/main` (corto).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub latest: Option<String>,
    /// Títulos de los commits que faltan (máx. 8, del más nuevo al más antiguo).
    pub changes: Vec<String>,
    /// Número de commits que faltan, si se sabe.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub behind: Option<usize>,
    /// Por qué no se pudo comprobar (`unknown`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    /// Por qué no se puede actualizar ahora mismo, aunque haya actualización.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blocker: Option<String>,
    pub updating: bool,
    pub source_dir: String,
}

fn short(c: &str) -> String {
    c.chars().take(7).collect()
}

/// Ejecuta git en el código fuente sin pedir credenciales y con tiempo límite.
fn git(args: &[&str], timeout: Duration) -> Result<String, String> {
    let mut child = Command::new("git")
        .args(args)
        .current_dir(SOURCE_DIR)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("no se pudo ejecutar git: {e}"))?;
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if start.elapsed() > timeout => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("git {} tardó demasiado", args.join(" ")));
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(50)),
            Err(e) => return Err(e.to_string()),
        }
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

fn quick(args: &[&str]) -> Result<String, String> {
    git(args, Duration::from_secs(10))
}

/// Motivo por el que no se puede actualizar sin perder trabajo, si lo hay.
fn blocker() -> Option<String> {
    match quick(&["rev-parse", "--abbrev-ref", "HEAD"]) {
        Ok(b) if b != BRANCH => {
            return Some(format!("El código está en la rama «{b}». Cambia a «{BRANCH}» para actualizar."));
        }
        Err(e) => return Some(e),
        _ => {}
    }
    if let Ok(s) = quick(&["status", "--porcelain", "--untracked-files=no"])
        && !s.is_empty()
    {
        let n = s.lines().count();
        return Some(format!(
            "Hay {n} archivo(s) del código con cambios sin guardar en un commit. Haz commit o descártalos para actualizar."
        ));
    }
    let remote = format!("{REMOTE}/{BRANCH}");
    let local_behind_or_equal = quick(&["merge-base", "--is-ancestor", "HEAD", &remote]).is_ok();
    let remote_behind = quick(&["merge-base", "--is-ancestor", &remote, "HEAD"]).is_ok();
    if !local_behind_or_equal && !remote_behind {
        return Some(format!(
            "Tu rama «{BRANCH}» local y la de GitHub tienen commits distintos. Resuélvelo en la terminal (git pull)."
        ));
    }
    None
}

pub fn status() -> UpdateStatus {
    let mut st = UpdateStatus {
        state: UpdateState::Unknown,
        current: short(BUILT_COMMIT),
        latest: None,
        changes: vec![],
        behind: None,
        message: None,
        blocker: None,
        updating: UPDATING.load(Ordering::SeqCst),
        source_dir: SOURCE_DIR.to_string(),
    };
    if BUILT_COMMIT.is_empty() {
        st.message = Some("Esta app se compiló sin información de versión.".into());
        return st;
    }
    if !Path::new(SOURCE_DIR).join(".git").exists() {
        st.message = Some(format!("No se encuentra el código fuente en {SOURCE_DIR}."));
        return st;
    }
    if let Err(e) = git(&["fetch", "--quiet", REMOTE, BRANCH], Duration::from_secs(30)) {
        st.message = Some(format!("No se pudo consultar GitHub: {e}"));
        return st;
    }
    let remote = format!("{REMOTE}/{BRANCH}");
    let latest = match quick(&["rev-parse", &remote]) {
        Ok(c) => c,
        Err(e) => {
            st.message = Some(e);
            return st;
        }
    };
    st.latest = Some(short(&latest));
    // Igual, o esta app ya incluye todo lo de GitHub (commits locales sin subir).
    if latest == BUILT_COMMIT || quick(&["merge-base", "--is-ancestor", &latest, BUILT_COMMIT]).is_ok() {
        st.state = UpdateState::UpToDate;
        return st;
    }
    st.state = UpdateState::Pending;
    let range = format!("{BUILT_COMMIT}..{latest}");
    st.behind = quick(&["rev-list", "--count", &range]).ok().and_then(|n| n.parse().ok());
    st.changes = quick(&["log", "--no-merges", "--format=%s", "-n", "8", &range])
        .map(|s| s.lines().map(str::to_string).collect())
        .unwrap_or_default();
    st.blocker = blocker();
    st
}

#[derive(Debug, Clone, Serialize)]
pub struct Progress {
    /// pull | deps | cli | app | restart
    pub step: &'static str,
    pub label: &'static str,
    pub index: usize,
    pub total: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct Finished {
    pub ok: bool,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub log: Option<String>,
}

/// Registro de la última actualización, junto al resto del estado de skillbank.
fn log_path(app: &AppHandle) -> PathBuf {
    let st = app.state::<crate::AppState>();
    let dir = st.ctx.read().map(|c| c.paths.state_dir.clone()).unwrap_or_else(|_| std::env::temp_dir());
    dir.join("update.log")
}

/// PATH con las herramientas de compilación aunque la app se abra desde el menú de Ubuntu.
fn build_path() -> String {
    let home = std::env::var("HOME").unwrap_or_default();
    let current = std::env::var("PATH").unwrap_or_else(|_| "/usr/local/bin:/usr/bin:/bin".into());
    format!("{home}/.cargo/bin:{home}/.local/bin:{current}")
}

/// Ejecuta un paso y copia su salida al registro. Devuelve las últimas líneas si falla.
fn run_step(program: &str, args: &[&str], log: &mut std::fs::File) -> Result<(), String> {
    let _ = writeln!(log, "\n$ {program} {}", args.join(" "));
    let mut child = Command::new(program)
        .args(args)
        .current_dir(SOURCE_DIR)
        .env("PATH", build_path())
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("CI", "1") // pnpm sin preguntas
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("no se pudo ejecutar {program}: {e}"))?;
    // stderr y stdout al mismo registro; stderr en un hilo para que ninguno se bloquee.
    let stderr = child.stderr.take().expect("stderr");
    let err_thread =
        std::thread::spawn(move || BufReader::new(stderr).lines().map_while(Result::ok).collect::<Vec<_>>());
    let mut tail: Vec<String> = Vec::new();
    for line in BufReader::new(child.stdout.take().expect("stdout")).lines().map_while(Result::ok) {
        let _ = writeln!(log, "{line}");
        tail.push(line);
    }
    let errs = err_thread.join().unwrap_or_default();
    for line in &errs {
        let _ = writeln!(log, "{line}");
    }
    tail.extend(errs);
    let status = child.wait().map_err(|e| e.to_string())?;
    if status.success() {
        Ok(())
    } else {
        let start = tail.len().saturating_sub(12);
        Err(tail[start..].join("\n"))
    }
}

/// Lanza la actualización en segundo plano. Emite `update-progress` y, al final,
/// `update-finished`; si todo sale bien, reinicia la app.
pub fn apply(app: AppHandle) -> Result<(), String> {
    let st = status();
    if st.state == UpdateState::Unknown {
        return Err(st.message.unwrap_or_else(|| "No se pudo comprobar la versión.".into()));
    }
    if let Some(b) = st.blocker {
        return Err(b);
    }
    if UPDATING.swap(true, Ordering::SeqCst) {
        return Err("Ya se está actualizando.".into());
    }
    std::thread::spawn(move || {
        let result = do_apply(&app);
        UPDATING.store(false, Ordering::SeqCst);
        match result {
            Ok(()) => {
                let _ = app.emit(
                    "update-finished",
                    Finished { ok: true, message: "Actualizado. Reiniciando…".into(), log: None },
                );
                std::thread::sleep(Duration::from_millis(800));
                restart(&app);
            }
            Err(message) => {
                let _ = app.emit(
                    "update-finished",
                    Finished { ok: false, message, log: Some(log_path(&app).display().to_string()) },
                );
            }
        }
    });
    Ok(())
}

fn do_apply(app: &AppHandle) -> Result<(), String> {
    let path = log_path(app);
    if let Some(p) = path.parent() {
        let _ = std::fs::create_dir_all(p);
    }
    let mut log = std::fs::File::create(&path).map_err(|e| format!("{}: {e}", path.display()))?;
    let steps: [(&str, &str, &str, Vec<&str>); 4] = [
        ("pull", "Descargando cambios de GitHub", "git", vec!["pull", "--ff-only", REMOTE, BRANCH]),
        ("deps", "Revisando dependencias", "pnpm", vec!["install", "--frozen-lockfile"]),
        ("cli", "Compilando el CLI", "bash", vec!["scripts/install-cli.sh"]),
        ("app", "Compilando la app (1–3 min)", "bash", vec!["scripts/install-desktop-entry.sh"]),
    ];
    let total = steps.len() + 1;
    for (i, (step, label, program, args)) in steps.iter().enumerate() {
        let _ = app.emit("update-progress", Progress { step, label, index: i + 1, total });
        run_step(program, args, &mut log).map_err(|tail| format!("Falló «{label}».\n{tail}"))?;
    }
    let _ = app.emit("update-progress", Progress { step: "restart", label: "Reiniciando", index: total, total });
    Ok(())
}

/// Abre la app recién instalada cuando esta termine (la app es de instancia única) y sale.
fn restart(app: &AppHandle) {
    let home = std::env::var("HOME").unwrap_or_default();
    let bin = format!("{home}/.local/bin/banco-de-skills");
    let pid = std::process::id();
    let script = format!("while kill -0 {pid} 2>/dev/null; do sleep 0.2; done; exec \"$0\"");
    use std::os::unix::process::CommandExt;
    let spawned = Command::new("sh")
        .arg("-c")
        .arg(script)
        .arg(&bin)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0)
        .spawn();
    if spawned.is_ok() {
        app.exit(0);
    }
}
