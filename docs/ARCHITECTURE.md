# FormMorph backend: arquitectura de referencia

Proyecto: `~/Desktop/FormMorph-backend` → `github.com/mrDesing502/FormMorph-backend` (privado).
Spec: `docs/superpowers/specs/2026-12-21-formmorph-backend-design.md` · Plan: `docs/PLAN.md`.
Stack: Node 24 · TypeScript · Express 5 · MongoDB Atlas · MCP · Vercel Functions.

## Tipo de arquitectura
**Monolito modular por capas.** Una sola app Express, dividida en **módulos por dominio**. Cada módulo tiene sus 4 capas:

```
Petición HTTP / MCP
      │
  routes       → define la URL y los middlewares (auth, rol, rate limit)
      │
  controller   → traduce HTTP: valida la entrada con Zod y arma la respuesta
      │
  service      → reglas de negocio (versionar, validar, cifrar, calcular)
      │
  repository   → único lugar que toca MongoDB; fuerza siempre orgId
      │
  MongoDB Atlas
```

Por qué monolito modular y no microservicios: un solo deploy en Vercel, sin red entre servicios, y los módulos
ya separados permiten extraer uno más adelante si hace falta.

## Vista general
```
 Clientes (link/QR) ──► /v1/public/*  ─┐
 Admin de org (JWT) ──► /v1/*          ├─► Express app (api/index.ts en Vercel)
 Superadmin (JWT+TOTP) ► /v1/platform/*│        │
 Agentes IA (API key) ─► /mcp         ─┘        ▼
                                  modules/ (auth, orgs, platform, forms, responses,
                                            analytics, segments, exports, apikeys, templates)
                                                │
                                  shared/ (db, crypto, logger, errores, middlewares)
                                                │
                       MongoDB Atlas ◄──────────┘    Upstash Redis (rate limit)
```

## Estructura de carpetas
```
api/index.ts              # entrada de Vercel: exporta la app
src/app.ts                # crea la app Express (middlewares + rutas)
src/server.ts             # arranque local
src/config/env.ts         # variables de entorno validadas con Zod
src/modules/<módulo>/     # routes.ts, controller.ts, service.ts, repository.ts, schemas.ts
src/mcp/                  # servidor MCP + tools (llaman a los services)
src/shared/               # db, crypto, auth, logger, errores, middlewares, TenantRepository
scripts/                  # seeds (superadmin, plantillas, respuestas de prueba)
tests/<módulo>/           # Vitest + mongodb-memory-server
```

## Ideas reutilizables para otros proyectos
1. **TenantRepository:** el filtro por organización lo pone una clase base, no cada desarrollador. Evita fugas entre clientes en cualquier SaaS multi-tenant.
2. **Versiones inmutables + `fieldKey` estable:** sirve para cualquier dato cuya estructura cambia (formularios, precios, contratos). Los reportes viejos nunca se rompen.
3. **Esquema en la base → JSON Schema → Ajv cacheado:** validación dinámica sin migraciones.
4. **Envelope encryption (KEK en env, DEK por cliente) + blind index HMAC:** cifrar PII y aun así buscar por email o teléfono. Sin dependencias nativas, compatible con Vercel.
5. **DSL de filtros con lista blanca → `$match`:** el usuario filtra lo que quiera sin inyectar consultas a Mongo.
6. **Aggregation con `$facet`:** todas las estadísticas en una sola consulta, sin traer registros a Node.
7. **MCP como una ruta más** que reutiliza los services: la API y la IA comparten la lógica.
8. **Superadmin que no ve datos sensibles:** separación de poderes desde el diseño.
9. **Invitaciones por link de un solo uso** (hash SHA-256 y expiración): sin proveedor de correo en el MVP.
10. **Documentación para agentes:** `docs/PLAN.md` (fases y tareas), `CLAUDE.md` (reglas), `AGENTS.md` (qué agente para qué).
