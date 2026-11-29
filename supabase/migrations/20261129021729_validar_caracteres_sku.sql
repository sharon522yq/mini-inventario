-- Aplicar después de resolver las filas existentes con SKU inválido.
alter table public.productos
  add constraint productos_sku_caracteres_validos
  check (public.productos_recortar_espacios(sku) ~ '^[A-Za-z0-9._-]+$');
