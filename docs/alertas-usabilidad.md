# Alertas ejecutivas — preparación de mejora de usabilidad

Base de Mobile: `5c4db3d91b4b3d2b1916ebaaf751ba8b21477249` (V0.43.2.1).

## Cambios preparados

- Renderizado atómico de Informe ejecutivo y restauración del ancla visual por clave persistente de alerta, incluida la siguiente alerta si desaparece la visible. Conserva los registros asociados expandidos. El alcance de restauración se reinicia al cambiar de filtros, pestaña o cuenta.
- Controlador de selección individual, selección de todo el conjunto elegible filtrado (no solo el viewport), selección parcial y limpieza. Barra fija y acciones individuales/masivas preparadas mediante `Executive432.enableAlertActions(adapter)`.
- Cada operación llama una vez al servicio individual autorizado; no considera éxito un HTTP 200 sin acuse persistido. La cancelación de descarte no ejecuta nada; un fallo parcial conserva las selecciones no confirmadas que siguen siendo elegibles. El procesamiento se detiene ante un cambio de autorización.

## Bloqueo de integración (no publicar todavía)

La versión actual de Mobile **no dispone de un servicio individual de decisiones de alertas**. `executive.js` recibe `rules.states` desde `nexo_reports`, y `nexo_report_put('rules','desktop',...)` reemplaza todo el documento de reglas. Escribir desde Mobile ese documento sin coordinar con Desktop podría perder cambios de cualquiera de los dispositivos. Tampoco se conoce el campo y vencimiento de la postergación implementados en Desktop.

Por eso **la barra y las casillas permanecen fuera de la interfaz** hasta conectar un adaptador verificado. El código no invoca nuevas RPC, no modifica Supabase ni altera reglas de generación de alertas. No hay simulación de éxito en producción.

El adaptador debe implementarse a partir del código Desktop real:

- `can(row, action)` determina elegibilidad de `reviewed`, `snoozed` o `dismissed` según el servicio existente.
- `execute(row, action)` valida sesión, clave, revisión y estado; invoca exactamente el servicio individual autorizado, resuelve respuestas ambiguas y devuelve `{key, action, persisted: true}` solo tras confirmación. Descarta únicamente la alerta, nunca la tarea. Debe garantizar idempotencia de reintentos y sincronización/reconciliación con Desktop sin reemplazar el snapshot.
- Vincular el adaptador tras cargar cada cuenta; se invalida al restablecer la sesión. Validar concurrencia, sincronización y reglas reales de postergación antes de activarlo; no ampliar permisos.

El repositorio Desktop no estaba disponible. No se implementó ni instaló el cambio en Windows. La versión y la caché de publicación no se incrementan en este borrador; al completar la integración, ajustar versiones y probar el despliegue coordinado.

## Evidencia y recuperación

- `npm test`: 39/39 (32 existentes y 7 nuevas; datos sintéticos).
- `npm run check` y `node --check` de ambos `executive.js`: correctos.
- Las pruebas nuevas cubren restauración del ancla, desaparición del registro, expansión, selección, cambio de alcance, deduplicación, acuses, fallo parcial, cambio de sesión y cancelación de descarte con adaptador sintético. No se pudo ejecutar Chromium: falta el binario del navegador en el entorno. Validaciones visuales reales en Android y Windows pendientes.
- Sin nuevas migraciones, sin datos de producción consultados/modificados y sin cambios en identidad, recordatorios, Outlook, dominio ejecutivo ni permisos.
- Mantener las 73 pruebas funcionales históricas y la regresión pendiente de recordatorios autónomos; no convertir las pruebas unitarias en aprobaciones físicas.
- Recuperación: la rama principal se conserva en el commit base. La rama correctiva se puede abandonar sin revertir datos ni instalar una compilación nueva.
