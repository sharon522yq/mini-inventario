import { test, expect, ingresar, agregar } from './fixtures.js';

test('rechaza un SKU duplicado con U+200B y conserva una sola fila', async ({ page, producto }) => {
  await ingresar(page);
  await expect(page.locator('#inventario')).toBeVisible();
  const fila = await agregar(page, producto, 7, 3);
  await expect(fila).toHaveCount(1);

  const skuInvisible = `${producto.sku}\u200B`;
  producto.skusExtra.push(skuInvisible);
  await page.getByLabel('Nombre', { exact: true }).fill(`${producto.nombre} duplicado`);
  const campoSku = page.getByLabel('SKU', { exact: true });
  await campoSku.fill(skuInvisible);
  await page.getByLabel('Cantidad', { exact: true }).fill('2');
  await page.getByLabel('Cantidad mínima', { exact: true }).fill('1');
  producto.creacionIntentada = true;
  await page.getByRole('button', { name: 'Agregar producto', exact: true }).click();

  await expect(campoSku).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText(/^SKU:/)).toBeVisible();
  // La coincidencia parcial cuenta también una fila guardada con U+200B al final.
  await expect(page.locator('#productos').getByRole('row').filter({ hasText: producto.sku })).toHaveCount(1);
});
