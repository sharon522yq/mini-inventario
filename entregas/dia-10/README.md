# Bitácora — Día 10: Resuelve un incidente de principio a fin

**Agente:** Codex (CLI), permisos "Ask for approval" · **Rama:** dia-10-incidente

**Enlaces**
- Issue: https://github.com/sharon522yq/mini-inventario/issues/18
- Pull request: https://github.com/sharon522yq/mini-inventario/pull/19
- URL pública: https://mini-inventario-ydan.onrender.com

## 1. Lectura del reporte

> «Pude guardar un producto con cantidad -5. La lista lo muestra como si nada y el inventario queda mal.»
> Si tu app ya lo bloquea: «Pude registrar dos productos con el mismo SKU».

**Mi hipótesis antes de pedir ayuda:** no debería ocurrir, porque desde el día 4 la web valida que la cantidad sea ≥ 0 y la tabla tiene `CHECK (cantidad >= 0)`; para el SKU existe un índice único por usuario. Si ocurriera, sería porque la restricción no se aplicó en Supabase o porque el dato entró sin pasar por la web.

## 2. Reproducción e investigación

### Prompt

> Tenemos este reporte de producción: «Pude guardar un producto con cantidad -5. [...]» Alternativo, si ya se bloquea: «Pude registrar dos productos con el mismo SKU». 1. Usa playwright-cli en modo headed para abrir https://mini-inventario-ydan.onrender.com. Yo iniciaré sesión a mano en esa ventana; espera a que te avise. No leas .env ni me pidas la contraseña. Después intenta reproducir los dos reportes y toma capturas en entregas/dia-10/. 2. [...] revisa los logs recientes de mini-inventario. 3. Con el MCP supabase-lectura, en solo lectura, consulta: las restricciones de public.productos, cuántas filas tienen cantidad < 0 o minimo < 0, y si hay SKU duplicados por usuario. 4. Explica la causa o confirma si el sistema ya lo bloquea, y en qué capas. No cambies nada todavía y no uses git.

Inicié sesión yo misma en la ventana que abrió `playwright-cli`, así el agente nunca vio la contraseña.

### Resultado: los dos reportes, tal como están escritos, ya se bloqueaban

| Intento en producción | Mensaje de la app | Capa que lo bloqueó |
|---|---|---|
| Cantidad -5 | "Cantidad: introduce un entero igual o mayor que cero." | Web (`validar()`) y base (`productos_cantidad_no_negativa`) |
| SKU `TOR-01` repetido | "SKU: ya existe un producto con ese SKU." | Base: índice único, HTTP 409 / `23505` |
| SKU ` tor-01 ` | "SKU: ya existe un producto con ese SKU." | Base: el índice usa `lower(productos_recortar_espacios(sku))` |

Con `supabase-lectura`: los 4 CHECK están validados, hay 0 filas con valores negativos y 0 SKU duplicados por usuario. Los logs de Render no mostraban errores.

![Intento con cantidad negativa](intento-01-cantidad-negativa.png)
![Mi intento manual con cantidad negativa](reproduccion-negativo.png)
![Intento con SKU repetido](intento-02-sku-TOR-01.png)
![Intento con minúsculas y espacios](intento-03-sku-minusculas-espacios.png)
![Resultado de los intentos](reproduccion-codex.png)
![Restricciones de la tabla](supabase-restricciones.png)
![Datos: sin negativos ni duplicados](supabase-datos.png)

### El hueco real: caracteres invisibles

Revisando la migración vi que `productos_recortar_espacios` quita espacios normales, pero **no el espacio de ancho cero (U+200B)**. Ese carácter es invisible y suele colarse al copiar un SKU desde Excel, un PDF o WhatsApp. Lo probé en producción y **el reporte se reprodujo**: "Tornillo copia" con SKU `TOR-01` + U+200B se guardó ("Producto agregado.") y la lista mostró **dos productos con SKU `TOR-01`**.

![Dos TOR-01 en la lista de producción](reproduccion-sku-invisible.png)
![Reproducción con playwright-cli](reproduccion-invisible-codex.png)

**Causa respaldada por los datos** (consulta con `supabase-lectura`):

| Producto | SKU | length | hex |
|---|---|---|---|
| tornillo | `TOR-01` | 6 | `544f522d3031` |
| Tornillo copia | `TOR-01` + U+200B | 7 | `544f522d3031e2808b` |

El índice único compara `lower(productos_recortar_espacios(sku))`; como U+200B (`e2808b`) no está en la lista de la función, los dos SKU son distintos para la base aunque se vean iguales. La web tampoco validaba qué caracteres tenía el SKU.

![Causa en los datos](causa-supabase-hex.png)

## 3. Issue

Codex creó el issue #18 con `gh issue create` (aprobado fuera del sandbox porque necesitaba internet). Incluye **pasos para reproducir**, **causa** con la evidencia y **criterios de aceptación**:

- La web rechaza un SKU con caracteres fuera de letras, números, `-`, `_` y `.`, con un mensaje en el campo SKU.
- La base rechaza el mismo caso con un CHECK aplicado por migración, aunque se omita la web.
- Se identifican las filas que incumplen la regla y se decide qué hacer antes de aplicar la restricción.
- Una prueba de Playwright reproduce el reporte, falla antes y pasa después.
- El CI está en verde y la URL pública ya rechaza el caso.

![Issue #18](issue.png)

## 4. Primero la prueba

### Prompt

> Estamos en la rama dia-10-incidente y trabajamos el issue #18. Solo escribe pruebas; NO corrijas productos.js, app.js, index.html ni la base todavía. 1. Crea tests/sku-invisible.spec.js [...] intentar agregar un segundo producto con el mismo SKU seguido de U+200B, y esperar que la app lo rechace: un mensaje de error visible en el campo SKU y una sola fila en #productos que contenga ese SKU. [...] 2. La limpieza debe borrar también el SKU con U+200B si llegó a guardarse, aunque la prueba falle. [...] 3. Agrega en test/productos.test.js una prueba unitaria [...]. No ejecutes las pruebas, no leas .env y no uses git.

- `tests/sku-invisible.spec.js`: crea un producto E2E, intenta el mismo SKU con U+200B y espera `aria-invalid="true"`, un mensaje "SKU:" y **una sola fila**. El SKU invisible se registra en `skusExtra` **antes** de enviarlo, para que el fixture lo borre aunque la prueba falle.
- `test/productos.test.js`: `validar()` debe rechazar el SKU con U+200B en alta y edición, sin enviar peticiones.

**Antes de corregir, las dos fallan:** la unitaria con *Missing expected rejection* y la de Playwright con `aria-invalid` vacío, porque la app aceptó el SKU.

![Prueba fallando antes de la corrección](prueba-falla.png)

## 5. Corrección en la web y en la base

### Prompt (el de la guía, con la regla concreta)

> Corrige el issue #18 validando el dato en la web y agregando una restricción en la base con una migración mediante el MCP de Supabase [...]. Regla: el SKU, ya recortado, solo puede tener letras A-Z/a-z, números, guion (-), guion bajo (_) y punto (.). 1. Primero, en solo lectura, muéstrame cuántas filas de public.productos incumplen la regla [...] y propón qué hacer con cada una. Espera mi aprobación antes de modificar datos. 2. Propón el SQL de la migración [...]. Espera mi aprobación antes de aplicarlo con apply_migration. 3. En public/productos.js, haz que validar() rechace el SKU [...]. 4. Conserva los finales de línea LF de los archivos. No leas .env, no ejecutes las pruebas y no uses git.

**Web** (`public/productos.js`):

```js
if (!errores.sku && !/^[A-Za-z0-9._-]+$/.test(sku)) {
  errores.sku = 'SKU: usa solo letras, números, guion (-), guion bajo (_) o punto (.).';
}
```

Además, `traducirError` reconoce la restricción nueva para mostrar el mismo mensaje si alguien se salta la web.

**Base** (`supabase/migrations/20261129021729_validar_caracteres_sku.sql`):

```sql
alter table public.productos
  add constraint productos_sku_caracteres_validos
  check (public.productos_recortar_espacios(sku) ~ '^[A-Za-z0-9._-]+$');
```

Uso una **lista de caracteres permitidos** en lugar de intentar quitar cada carácter invisible: así también quedan fuera el guion no separable, los espacios internos y cualquier otro carácter Unicode que se vea igual que uno normal.

### Qué pasó con las filas incorrectas

Antes de aplicar la restricción, la consulta encontró **1 fila** que incumplía la regla: "Tornillo copia" (`TOR-01` + U+200B), la que creamos al reproducir el reporte.

- Quitar solo el U+200B no era posible: quedaría `TOR-01` y chocaría con el índice único, porque ese usuario ya tiene un `TOR-01`.
- Decidí **renombrarla a `TOR-01-COPIA`** en lugar de borrarla. Con datos reales, borrar el producto de un usuario sin avisarle es mala práctica, y renombrar es reversible. El usuario puede borrarlo después si quiere.

Orden aplicado y aprobado paso a paso: `UPDATE ... WHERE id = '33a19950-...'` (solo esa fila) → nuevo recuento: **0 filas inválidas** → `apply_migration` con el SQL exacto del archivo → verificación: `productos_sku_caracteres_validos` existe con `convalidated = true`.

![Fila que incumplía la regla](filas-incorrectas.png)
![Migración aplicada](migracion-aplicada.png)

**Después de corregir, todo pasa:** 19/19 pruebas unitarias y 7/7 de Playwright, incluidas las 6 que ya existían.

![Pruebas unitarias en verde](prueba-pasa-unitarias.png)
![Playwright en verde](prueba-pasa.png)

## 6. Publicación y verificación

PR #19 con `Closes #18`. El CI de Playwright pasó en verde; lo fusioné y Render desplegó el commit `7a1463f` automáticamente.

![CI en verde](ci-verde.png)

Al fusionar, GitHub cerró el issue #18 automáticamente gracias a `Closes #18`:

![Issue #18 cerrado](issue-cerrado.png)

**Cómo comprobé que funciona en producción:** con el MCP de Render confirmé que `7a1463f` está live. En la URL pública, con `usuario1`, repetí el caso del issue ("Tornillo copia 2", `TOR-01` + U+200B):

- El campo SKU muestra el error y `aria-invalid="true"`.
- Se registraron **0 peticiones POST**: la web lo frena antes de llamar a Supabase.
- La lista conserva un solo `TOR-01`.

Y aunque alguien se saltara la web, la base ya lo rechaza por la restricción validada.

![Verificación en producción](verificacion-produccion.png)
![Verificación del agente](verificacion-produccion-codex.png)

## Errores de la IA y cómo los detecté

1. **Volvió a cambiar los finales de línea** de `tests/fixtures.js` y `test/productos.test.js` (CRLF y LF mezclados), igual que en el día 9 con `server.js`. `git diff --stat` mostraba 188 líneas cambiadas cuando el cambio real era de 17. Los convertí a LF antes del commit; en el prompt de la corrección se lo pedí explícitamente y esa vez lo respetó.
2. **Una prueba falló por la razón equivocada.** La primera vez la prueba de Playwright se agotó a los 45 s. El error parecía del bug, pero en `error-context.md` se veía que nunca pasó del inicio de sesión ("No se pudo completar el acceso", un fallo de red). Agregué `expect(page.locator('#inventario')).toBeVisible()` después de `ingresar()`, igual que en las demás pruebas, y la siguiente corrida falló en la línea correcta (`aria-invalid`). Una prueba en rojo no basta: hay que leer **por qué** falla.

## Comandos y herramientas aprobados o rechazados

- **Rechacé** que el agente leyera `.env` o me pidiera la contraseña: inicié sesión a mano en la ventana de `playwright-cli`.
- **Aprobé** `playwright-cli` y `gh issue create` fuera del sandbox porque necesitaban internet, siempre con "solo esta vez".
- **Aprobé el MCP `supabase` (con escritura) solo para este paso:** `codex mcp login supabase` antes de corregir y `codex mcp logout supabase` justo después. El resto del día usé `supabase-lectura`.
- **Aprobé el UPDATE solo con `WHERE id` de la fila concreta**, después de ver la propuesta; habría rechazado un UPDATE o DELETE sin filtro.
- **Aprobé `apply_migration`** solo después de comprobar que había 0 filas inválidas y que el SQL era el mismo del archivo.
- No dejé que Codex usara `git`: commits, push, PR y merge los hice yo.

## Cierre del ciclo

**Qué aprendió el sistema.** Las restricciones del día 4 cubrían los casos obvios (negativos, mayúsculas, espacios), pero no los caracteres que *se ven* iguales. Ahora el SKU tiene una regla de caracteres permitidos en las dos capas, y una prueba de regresión (E2E y unitaria) impide que el hueco vuelva. La lección general: para validar texto que identifica algo, es mejor una lista de caracteres permitidos que intentar limpiar todos los posibles caracteres raros.

**Siguiente requisito.** Implementar **"Eliminar productos"** (issue #7, todavía abierto). Este incidente lo hizo evidente: la fila `TOR-01-COPIA` que renombré solo se puede quitar desde la base, porque la app no tiene forma de borrar. La base ya está lista (la política RLS `productos_delete_propios` existe desde el día 4); falta el botón en la web con confirmación antes de borrar, y su prueba de Playwright con limpieza.

**Un riesgo que encontré para revisar.** El archivo `error-context.md` que genera Playwright cuando una prueba falla guardó **la contraseña de prueba en texto plano**, dentro del snapshot de la página. Localmente `test-results/` está en `.gitignore`, pero el CI sube `playwright-report` como artefacto cuando algo falla. Hay que revisar que ese reporte no exponga la contraseña, o vaciar el campo antes del snapshot.

**Qué le delegaría a un agente:** reproducir el reporte con `playwright-cli`, leer logs con el MCP de Render, hacer consultas de solo lectura, redactar el issue, escribir la primera versión de la prueba y del SQL, y verificar el despliegue.

**Qué seguiría revisando yo:** que la prueba falle **por la razón correcta**; cualquier modificación de datos o del esquema en producción (qué filas, con qué `WHERE`, y qué hacer con ellas); que los diffs tengan solo el cambio real; qué permisos tiene el agente en cada momento (escritura solo cuando hace falta); que ningún secreto llegue al agente, al repo o a los artefactos; y la decisión final de merge y despliegue.

## Comprobación de criterios

| Criterio | Evidencia |
|---|---|
| Reproducción (15) | Capturas en producción y causa respaldada por datos (length y hex) y logs (sección 2) |
| Issue (10) | #18 con pasos, causa y criterios de aceptación (sección 3) |
| Prueba (20) | Falla antes (`prueba-falla.png`) y pasa después (`prueba-pasa.png`, `prueba-pasa-unitarias.png`) |
| Corrección (15) | Validación web + CHECK en la base; 1 fila incorrecta renombrada antes de aplicar (sección 5) |
| Producción (20) | CI en verde, despliegue live y la URL pública rechaza el caso (sección 6) |
| Bitácora y cierre (20) | Este archivo: prompts, errores de la IA, aprobaciones, siguiente requisito y qué seguir revisando |
