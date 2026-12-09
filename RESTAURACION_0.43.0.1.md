# Restauración de NEXO Mobile 0.43.0.1

La actualización no crea tablas ni modifica políticas RLS. Sólo actualiza el cliente web y la Edge Function `nexo-mobile-ai`.

Para restaurar la versión anterior:

1. Volver a publicar el commit `9609d2a` en GitHub Pages.
2. Volver a desplegar la versión 2 de `nexo-mobile-ai` desde el historial de funciones de Supabase si fuera necesario.
3. No eliminar tareas ni modificar `nexo_shared_boards`, `nexo_workspaces`, `nexo_board_members`, `nexo_reminders` o `nexo_push_subscriptions`.

Las tareas recuperadas por la fusión Mobile–Desktop conservan sus identificadores; la restauración del cliente no requiere revertir datos.
