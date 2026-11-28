import { expect, test } from '@playwright/test';

test('the console renders and reaches the API', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });

  const response = await page.goto('/');

  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle('GrowthPilot AI');
  await expect(page.getByRole('heading', { level: 1, name: 'GrowthPilot AI' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('API ready');
  expect(errors).toEqual([]);
});

test('tailwind styles are applied', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('font-weight', '600');
});

test('security headers are set and the framework is not advertised', async ({ request }) => {
  const response = await request.get('/');
  expect(response.headers()['x-frame-options']).toBe('DENY');
  expect(response.headers()['x-content-type-options']).toBe('nosniff');
  expect(response.headers()['x-powered-by']).toBeUndefined();
});
