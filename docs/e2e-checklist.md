# Checklist manual de punta a punta

Marca cada punto al probarlo con agentes reales.

## Fase 1a — CLI con agentes

- [ ] `scripts/install-cli.sh` instala `~/.local/bin/skillbank` y la guía en los agentes detectados.
- [ ] `skillbank agents list` muestra la guía como `current` en Claude Code y Cursor (y Antigravity si está instalado).
- [ ] Decirle al agente "conéctate con mi banco de skills" → la app lo pone en verde sin recargar.
- [ ] **Claude Code, proyecto A:** "sube la skill X a mi banco" → ejecuta `skillbank push … --json` y X aparece en `skillbank list`.
- [ ] Editar X en A y pedir de nuevo "súbela" → exit 5 → Claude resume los cambios y **pregunta**; solo tras "sí" usa `--force`.
- [ ] **Claude Code, proyecto B:** "trae la skill X de mi banco" → aparece `.claude/skills/X` y se puede usar en la misma sesión.
- [ ] Editar X en B y pedir "tráela otra vez" → conflicto `modified`; Claude ofrece subir primero los cambios.
- [ ] **Cursor:** "trae la skill X" → aparece una sola vez en el selector de skills.
- [ ] **Antigravity** (cuando esté instalado): `skillbank agents install-guide --agent antigravity` y repetir.
- [ ] **Grok Bot:** `skillbank push … --agent grokbot --json` desde `agent-data/workflows/<id>` y `skillbank pull <id> --agent grokbot --json` deja la skill en esa carpeta (en la nube, `/home/box/agent-data/workflows`). La app muestra detectado o no, la ruta y el número de skills.

## Fase 1b

- [ ] Un zip `skillbank export X --claude-ai` se sube bien en claude.ai.
- [ ] `skillbank scan --global --import` trae las skills de `~/.claude/skills` y `~/.agents/skills` sin duplicar los symlinks.

## Fase 2 — App

- [ ] `scripts/install-desktop-entry.sh` y "Banco de Skills" aparece en **Mostrar aplicaciones**.
- [ ] Con la app abierta, un agente sube una skill y aparece sola en la Biblioteca
      (para diagnosticar: `SKILLBANK_DEBUG=1 banco-de-skills` muestra los eventos en la terminal).
- [ ] Al anclarla al dock, la ventana abierta se agrupa bajo el mismo ícono.

- [ ] Un `push` desde el CLI aparece en la app en menos de 1 s.
- [ ] Editar en la app mientras el CLI sobrescribe la misma skill muestra el aviso de conflicto.
- [ ] "Banco de Skills" aparece en **Mostrar aplicaciones** (Show Apps) con su ícono, abre la app y se puede anclar al dock.
- [ ] `sudo apt install ./banco-de-skills_*.deb` deja `/usr/bin/skillbank` y la app en Show Apps; `apt remove` limpia ambos.

## Fase 3 — Drive

- [ ] Primera sincronización con `gdrive:BancoDeSkills`.
- [ ] Con un segundo banco (`--bank /tmp/bank2`) editando la misma skill: aparece `.sbconflict` y se resuelve.
- [ ] Sin conexión: el CLI sigue funcionando y la app muestra "cambios pendientes".
