# Restauración de NEXO Mobile 0.43.0

El respaldo previo está en `NEXO_RESPALDOS/NEXO-Mobile-before-0.43.0-20261209-112237`.

Para restaurar el código, detener el despliegue y copiar el contenido del respaldo sobre el repositorio, preservando `.git`. La migración sólo agrega tablas y una función; no elimina ni transforma datos existentes. Si se necesitara revertir exclusivamente la infraestructura nueva, eliminar `nexo_mobile_ai_action_receipts`, `nexo_mobile_ai_conversations` y la función `nexo_mobile_move_task` después de exportar cualquier conversación creada. No modificar `nexo_workspaces`, `nexo_shared_boards`, `nexo_board_members` ni `nexo_reminders`.

El historial móvil 0.43.0 permanece en IndexedDB (`nexo-mobile-ai`) y puede conservarse aunque se vuelva a la versión anterior.
