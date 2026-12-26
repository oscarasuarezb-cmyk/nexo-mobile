# NEXO Mobile 0.43.2.2 · Alertas del Informe ejecutivo

## Estado

La copia local parte del borrador [PR 10](https://github.com/oscarasuarezb-cmyk/nexo-mobile/pull/10) en `99c0b1a25c92baaa91a49aad5256d6bf1eba70a9`. Los cambios están preparados para validación coordinada con Desktop. No se han publicado ni se ha conectado la prueba a datos de producción.

## Gestión de alertas

- La interfaz conserva la posición de la primera alerta visible con su clave y su desplazamiento. Al cambiar una decisión, la fecha de actualización puede moverla al principio. En ese caso se toma la siguiente alerta sin modificar. Si el lote afecta a todas las visibles se conserva la posición numérica dentro de los límites de la lista. Se mantienen los detalles abiertos y se restaura la posición tras cerrar el editor de tareas.
- La barra fija muestra el total de seleccionadas y la cantidad que admite cada acción. Seleccionar todas incluye las alertas elegibles del filtro actual, aunque estén fuera de la pantalla. Cambiar los filtros, la pestaña o la cuenta limpia la selección.
- Para revisar y descartar se excluyen los estados ya aplicados. Posponer fija un plazo de 24 horas con el reloj del servidor y respeta las reglas de Desktop. Descartar requiere confirmación. Ninguna de estas operaciones escribe en las tareas.
- Cada acuse incluye la clave, la decisión y la revisión del servidor. Una respuesta perdida se contrasta con el recibo de la operación. Ante un fallo parcial quedan marcadas las alertas pendientes de confirmar. Reintentar fallidas procesa solo las seleccionadas que conservan la misma versión. Si cambió la alerta se debe revisar su estado actual.
- La gestión requiere conexión, una sesión válida y alertas publicadas por Desktop con `decisionId` y la misma condición e importancia. Las demás muestran que falta sincronizar. Las ediciones de tareas conservan sus permisos de tablero.

## Integración y puesta en servicio

1. Respaldar el entorno de destino antes de publicar. El respaldo local del borrador incluye los archivos de Supabase y el código de la PWA.
2. Aplicar en un entorno de prueba la migración `supabase/migrations/20261226170000_nexo_alert_decisions.sql` después de la migración de informes 432. Amplía el tipo de registro admitido en `nexo_reports`, conserva la política de lectura por propietario y restringe las dos funciones a usuarios autenticados. No concede escritura directa a los clientes.
3. Actualizar la función `nexo-executive` con `_shared/alert-decisions.js`. La PWA y los informes usan el mismo criterio para aceptar recibos.
4. Actualizar y sincronizar Desktop. La RPC `nexo_rules_put_if_current(payload, alert_cursor)` devuelve falso si llegó un recibo que todavía no se leyó. Desktop debe volver a sincronizar antes de publicar el perfil.
5. Publicar la PWA desde la raíz siguiendo el flujo de GitHub Pages existente. Verificar en Más la versión 0.43.2.2 y la caché 4322. El cliente invoca `nexo_alert_apply(expected_owner, alert_key, expected_decision_id, decision_id, desired_state)`. El servidor valida la sesión, la existencia de la clave en el perfil y la decisión anterior, y conserva un recibo por usuario y clave. Una repetición conserva la hora y la postergación inicial. Mobile nunca reemplaza las reglas de Desktop.
6. Verificar en dos equipos los cambios en ambas direcciones, la reconexión, una actualización simultánea y los filtros. Mantener el borrador sin fusionar hasta validar el despliegue coordinado.

## Pruebas y recuperación

- Ejecutar `npm test` y `npm run check`. En PostgreSQL aislado, ejecutar `test/alert-decisions.sql` después de ambas migraciones. La prueba usa una cuenta ficticia y revierte la transacción.
- Para comprobar la equivalencia de fórmulas, indicar la carpeta de Desktop en `NEXO_DESKTOP_DIR` y ejecutar `node scripts/build-domain.mjs --check`. El generador localiza las funciones de alerta por nombre para que los cambios en el esquema de sincronización no desplacen el código extraído.
- Pruebas locales realizadas con Chrome en formato móvil y PostgreSQL efímero PGlite. Se usaron 24 alertas de muestra, un filtro de 12 y un fallo simulado. Se comprobó el desplazamiento tras tres acciones, el guardado del editor con tablero simulado, el descarte cancelado y confirmado, el reintento de una sola alerta, la recarga y cuatro anchos de pantalla.
- Quedan pendientes las pruebas físicas y la sincronización contra un entorno real. Las 73 pruebas históricas permanecen registradas por separado, incluida la regresión pendiente de recordatorios autónomos.
- Para volver a la interfaz anterior, recuperar la publicación previa y actualizar la caché. Conservar los recibos y sincronizarlos antes de retirar componentes. No eliminar registros de usuarios ni revertir la restricción de tipos mientras existan recibos.
