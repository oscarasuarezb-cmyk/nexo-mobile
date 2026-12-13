# Restauración NEXO Mobile 0.43.0.2

Respaldo previo: `NEXO_RESPALDOS/NEXO-Mobile-0.43.0.1-before-0.43.0.2-20261212`.

Contiene el código 0.43.0.1, el esquema público, los datos públicos y el estado previo del esquema Cron. Los respaldos Push contienen datos sensibles de suscripción y deben conservarse localmente.

## Restaurar la aplicación

1. Publicar el contenido de `source` del respaldo en la rama de GitHub Pages.
2. Abrir `/nexo-mobile/update.html` en el dispositivo para retirar la caché `nexo-mobile-v4302`.
3. No borrar los datos del navegador ni `%APPDATA%\nexo-desktop`.

## Revertir infraestructura

Antes de ejecutar una reversión, exportar nuevamente los datos actuales.

```sql
select cron.unschedule('nexo-push-every-30-seconds');
drop function if exists public.nexo_dispatch_push();
drop function if exists public.nexo_claim_push_jobs();
```

Después, restaurar la definición anterior de `nexo_claim_push_jobs` desde `supabase-public-schema.sql`. No eliminar las columnas diagnósticas ni `nexo_push_worker_state` salvo que se haya comprobado que no contienen evidencia necesaria para soporte.

Para restauración completa, aplicar primero el esquema respaldado y después `supabase-public-data.sql` en un entorno de recuperación. Nunca importar el respaldo sobre producción sin verificar claves primarias y versiones actuales.
