use std::path::Path;
use std::process::Command;

fn main() {
    embed_git_info();
    tauri_build::build()
}

/// Graba en el binario el commit del que sale y la carpeta del código, para que la app sepa
/// si está igual que el repositorio de GitHub y pueda actualizarse sola.
fn embed_git_info() {
    let manifest = std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR");
    let root = Path::new(&manifest).parent().expect("raíz del repositorio");
    let commit = Command::new("git")
        .args(["rev-parse", "HEAD"])
        .current_dir(root)
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();
    println!("cargo:rustc-env=SKILLBANK_GIT_COMMIT={commit}");
    println!("cargo:rustc-env=SKILLBANK_SOURCE_DIR={}", root.display());
    // Volver a ejecutar cuando cambie el commit actual (commit, pull, checkout).
    for f in [".git/HEAD", ".git/logs/HEAD"] {
        if root.join(f).exists() {
            println!("cargo:rerun-if-changed=../{f}");
        }
    }
}
