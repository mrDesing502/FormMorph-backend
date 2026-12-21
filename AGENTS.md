# FormMorph backend — agentes y modelos

La sesión principal (Opus) planifica, reparte y revisa, pero no implementa. Cada tarea de `docs/PLAN.md` va a **un**
subagente, con un brief que incluye objetivo, archivos, interfaces de la tarea, restricciones globales y criterio de
terminado. Reporte final de 15 líneas como máximo. **Nunca usar Fable ni `critico-fable`.**

## Qué agente para qué

| Trabajo | Agente | Modelo · esfuerzo |
|---|---|---|
| Explorar el repo, leer y resumir | `codebase-scout` / `rapido-haiku` | Haiku · low |
| Scaffold, módulos CRUD, rutas, MCP (1.1, 2.x, 3.2–3.4, 4.3, 6.1, 7.x) | `fullstack-web-engineer` o `estandar-sonnet` | Sonnet · medium |
| Tests difíciles, fixtures y TDD de bugs | `test-engineer` | Sonnet · medium |
| Validador dinámico y envío público (4.1, 4.2) | `estandar-sonnet` | Sonnet · medium |
| Aggregations, índices y rendimiento (5.1–5.3) | `db-performance-engineer` | Sonnet · medium |
| Cifrado, blind index y auth (2.1, 2.2, 3.1) | `estandar-sonnet` implementa; `experto-opus` revisa | Sonnet · medium / Opus · high |
| Auditoría de seguridad (8.1) | `app-security-auditor` + `security-auditor` | Sonnet · medium (Opus · high si hay hallazgo crítico) |
| Revisión de código por fase | `code-reviewer` | Sonnet · medium |
| Preflight y deploy (1.2, 8.2) | `deploy-preflight-checker`, `vercel:deployment-expert` | Sonnet · medium |
| Bug que no se entiende | `root-cause-debugger` | Sonnet · medium → Opus · high si falla |

## Reglas
- Lanzar en paralelo solo las tareas sin archivos en común. Por ejemplo, 3.1 (crypto) y 3.2 (forms) pueden ir juntas.
  Nunca dos agentes editando el mismo archivo.
- El subagente verifica con salida mínima: `npx vitest run --reporter=dot | tail -5`, `npm run typecheck`.
- La sesión principal revisa el diff y corre los tests antes de marcar `[x]`. Si algo falla, reintenta subiendo un nivel
  (Sonnet → Opus · high como máximo).
- Bucles de ajuste (rendimiento): 3 iteraciones como máximo, después reportar cifras.
- Ningún agente hace commit, push ni `vercel deploy --prod` sin una orden explícita del usuario.
- Ningún agente escribe secretos en archivos versionados ni en Obsidian.
