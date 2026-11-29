# Bitácora — Día 9: Publica tu app y diagnostica un despliegue fallido

**Agente:** Codex (CLI), permisos "Ask for approval" · **Ramas:** dia-09-render (PR #16) y dia-09-bitacora · **Falla y reparación:** commits directos en `main`

**URL pública:** https://mini-inventario-ydan.onrender.com

## Prompts clave

1. Contenedor (el de la guía más lo que necesita este proyecto):
   > Crea un Dockerfile para Mini Inventario y un .dockerignore que excluya .env, node_modules, tests y entregas. La app debe escuchar en 0.0.0.0 y en process.env.PORT. No copies secretos a la imagen. Explícame cada instrucción. [...] Usa una imagen oficial node:22 [...] Instala solo dependencias de producción con npm ci --omit=dev [...] ejecuta como usuario node, no como root. En server.js cambia solo app.listen para que use '0.0.0.0' como host [...] No ejecutes docker ni git.

2. Conexión del MCP de Render:
   > Usa el MCP de Render y ejecuta solo list_workspaces y list_services. Muéstrame mis workspaces y servicios. No cambies nada, no lances despliegues y no modifiques variables de entorno.

3. Diagnóstico (el de la guía):
   > Usa el MCP de Render para listar el último despliegue de mi servicio y leer sus logs. Explícame la causa exacta de la falla y qué línea la provocó. No cambies variables ni lances despliegues sin preguntarme.

4. Verificación final:
   > El workspace de Render ya está confirmado: NEXUS (tea-daumk9npn0mc7389fgeg). Ejecuta select_workspace con ese ID sin volver a preguntarme. Después usa el MCP de Render para confirmar que el último despliegue de mini-inventario está live. Luego usa playwright-cli para abrir https://mini-inventario-ydan.onrender.com/health y https://mini-inventario-ydan.onrender.com, y guarda una captura de la página principal en entregas/dia-09/verificacion-agente.png. No inicies sesión, no leas .env, no cambies variables, no lances despliegues y no uses git.

## 1. Contenedor en local

`Dockerfile`:

```dockerfile
FROM node:22-slim                      # imagen oficial, Node 22 como pide package.json
ENV NODE_ENV=production
WORKDIR /app
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --omit=dev                  # solo dependencias de producción (incluye supabase-js para /vendor/supabase.js)
COPY --chown=node:node server.js ./    # se copia solo lo necesario, no todo el repositorio
COPY --chown=node:node public/ ./public/
USER node                              # la app no corre como root
EXPOSE 3000
CMD ["npm", "start"]
```

En `server.js` solo cambió `app.listen(port, '0.0.0.0', ...)`; el puerto sigue siendo `process.env.PORT || 3000`. Así funciona dentro del contenedor y con el puerto 10000 que asigna Render.

```powershell
docker build -t mini-inventario .
docker run --rm mini-inventario ls -a /app
docker run --env-file .env -e PORT=3000 -p 3000:3000 mini-inventario
```

La imagen se construyó y la app abrió en `http://localhost:3000` con la sesión de `usuario1@prueba.com`.

![Build, contenido de la imagen y docker run](contenedor-local.png)
![docker run en ejecución](funcionamiento-docker.png)
![App en el contenedor con la sesión iniciada](app-local.png)

## 2. Secretos

- `.dockerignore` excluye `.env`, `.env.*`, `**/.env`, `**/.env.*`, `node_modules`, `tests`, `test`, `entregas`, `.git`, `.venv`, `mcp-inventario`, `test-results`, `playwright-report`, `.agents`, `.codex`, `docs` y `*.docx`.
- Además, el Dockerfile copia archivos uno por uno. `ls -a /app` dentro de la imagen muestra solo `node_modules`, `package.json`, `package-lock.json`, `public` y `server.js`: **no hay `.env`**.
- En local, las variables entran al ejecutar (`--env-file .env`), no al construir.
- En Render, `SUPABASE_URL` y `SUPABASE_KEY` (la llave `sb_publishable_`) están en **Environment**, con los valores ocultos. No agregué `TEST_EMAIL` ni `TEST_PASSWORD` porque la app no los usa, ni `PORT` porque Render lo asigna.

![Imagen sin .env](imagen-sin-secretos.png)
![Variables en el panel de Render](render-variables.png)

## 3. Publicación en Render

Web Service conectado a `sharon522yq/mini-inventario`: Language **Docker**, rama `main`, instancia **Free**, región Oregon y Auto-Deploy **On Commit**.

El primer despliegue (`624b9ad`, merge del PR #16) terminó con *Your service is live* en el puerto 10000. Inicié sesión con `usuario1@prueba.com` en la URL pública y aparecieron sus productos.

![Your service is live](render-live.png)
![Sesión iniciada en la URL pública](url-publica.png)

## 4. MCP de Render

Seguí la guía oficial de Render para Codex CLI y lo conecté con OAuth, sin crear ni pegar ninguna API key:

```powershell
codex mcp add render --url https://mcp.render.com/mcp --oauth-client-id codex
codex mcp login render
codex mcp list
```

`/mcp` muestra `render: connected (50 tools)`. Con `list_workspaces` y `list_services` encontró el workspace NEXUS y el servicio `mini-inventario`.

![MCP de Render conectado](mcp-render.png)
![Workspaces y servicios](busqueda-mcp-render.png)

## 5. Falla provocada y diagnóstico

Agregué en `main` la línea `RUN npm run no-existe` debajo de `RUN npm ci --omit=dev` (commit `277ba40`). Render la tomó por Auto-Deploy y el despliegue falló; la URL siguió funcionando con el despliegue anterior.

![Cambio en el Dockerfile](commit-falla.png)
![Despliegue fallido en Render](render-fallo.png)

**Diagnóstico con el MCP** (`list_services`, `list_deploys`, `list_logs`):

- Despliegue `dep-dc4sjq3rjlhs738ae2qg`, estado `build_failed`, commit `277ba40`.
- Línea responsable: `Dockerfile:9` → `RUN npm run no-existe`.
- Log: `npm error Missing script: "no-existe"` y `process "/bin/sh -c npm run no-existe" did not complete successfully: exit code: 1`.
- Causa: `package.json` solo define los scripts `start` y `test`; npm devuelve código 1 y Docker detiene la construcción antes de iniciar la app.
- No modificó archivos ni variables y no lanzó despliegues.

![Diagnóstico con el MCP de Render](diagnostico-mcp.png)

## 6. Reparación y verificación

Quité la línea (commit `e9070c9`). Render desplegó solo y quedó la secuencia ✅ `624b9ad` → ❌ `277ba40` → ✅ `e9070c9`.

![Despliegue reparado](render-reparado.png)

**Cómo comprobé que funciona:**

1. Con el MCP de Render, el último despliegue (`dep-dc4sr9m0tbcc73dj7ktg`) está **live**.
2. `playwright-cli` abrió `/health` → HTTP 200 `{"status":"ok"}` y la página principal con el título "Mini Inventario".
3. Inicié sesión a mano en la URL pública con `usuario1` (sección 3).

![Verificación del agente](verificacion-mcp.png)
![Captura tomada por playwright-cli](verificacion-agente.png)

## Errores de la IA y cómo los detecté

1. **Cambió los finales de línea de todo `server.js`.** Le pedí cambiar solo `app.listen`, pero dejó el archivo con CRLF y LF mezclados. `git diff --stat` mostraba 108 líneas cambiadas en lugar de 2; con `git diff --ignore-cr-at-eol --stat` se veía que solo era una línea real. Lo corregí convirtiendo el archivo a LF antes del commit.
2. **Se quedó en un ciclo preguntando por el workspace.** En el diagnóstico respondí "Sí, usar NEXUS" en el selector y Codex volvió a preguntar dos veces sin consultar nada. Lo resolví respondiendo por escrito con el ID `tea-daumk9npn0mc7389fgeg`; en la verificación final se lo di desde el primer prompt.

![Codex preguntando otra vez por el workspace](error-ia-workspace.png)

3. **Error de entorno:** en un intento Codex abrió en `C:\WINDOWS\system32` (terminal de administrador) y no pudo crear procesos (`helper_unknown_error`). Lo detecté por la ruta en la barra de estado y lo abrí de nuevo desde la carpeta del proyecto en una terminal normal.

## Comandos y herramientas aprobados o rechazados

- **Aprobé** que Codex creara `Dockerfile` y `.dockerignore` y editara solo la línea de `app.listen`.
- **No dejé** que Codex ejecutara `docker` ni `git`: el build, los commits y el PR los hice yo.
- **Aprobé** solo herramientas de lectura del MCP de Render: `list_workspaces`, `select_workspace` (solo elige el workspace de la sesión), `list_services`, `list_deploys`, `get_deploy` y `list_logs`.
- **Habría rechazado** `update_environment_variables` y `trigger_deploy`: las variables se cambian solo en el panel y los despliegues los dispara mi commit. No los pidió.
- **Aprobé** `playwright-cli` fuera del sandbox porque necesitaba internet para abrir la URL pública, y solo abría páginas y tomaba una captura, sin iniciar sesión.
- No elegí "Always allow" ni "don't ask again".

## Comprobación de criterios

| Criterio | Evidencia |
|---|---|
| Contenedor (20) | `docker build` y `docker run` funcionando en local con la sesión iniciada (sección 1) |
| Publicación (25) | URL pública con la sesión de `usuario1` (sección 3) |
| Secretos (10) | `.dockerignore` excluye `.env`, la imagen no lo contiene y las llaves están en el panel (sección 2) |
| Diagnóstico (25) | Causa y línea exactas con el MCP de Render (sección 5) |
| Bitácora (20) | Prompts, errores de la IA, comandos aprobados y rechazados, y comprobación (este archivo) |

**Extra:** Health Check Path `/health` configurado en Settings → Health Checks del servicio; Render usa la ruta `/health` de la app para saber si el despliegue está sano.

![Health Check Path en Render](health-check.png)
