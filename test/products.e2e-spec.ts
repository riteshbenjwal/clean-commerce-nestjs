import { INestApplication } from '@nestjs/common';
import { App } from 'supertest/types';
import { createTestApp } from './helpers/create-test-app';
import {
  createProduct,
  http,
  ProductResponse,
  uniqueSuffix,
} from './helpers/api.helper';

describe('Products API (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createTestApp();
  }, 60000);

  afterAll(async () => {
    await app.close();
  });

  it('POST /products creates a product', async () => {
    const sku = `E2E-CREATE-${uniqueSuffix()}`;

    await http(app)
      .post('/products')
      .send({
        name: 'E2E Keyboard',
        description: 'Mechanical keyboard for e2e',
        sku,
        price: 129.99,
        currency: 'USD',
        stock: 40,
      })
      .expect(201);

    const list = await http(app).get('/products').expect(200);
    const created = (list.body as ProductResponse[]).find((p) => p.sku === sku);

    expect(created).toBeDefined();
    expect(created!.name).toBe('E2E Keyboard');
    expect(created!.price).toBe(129.99);
    expect(created!.stock).toBe(40);
    expect(created!.isActive).toBe(true);
  });

  it('POST /products rejects invalid body', async () => {
    const res = await http(app).post('/products').send({ name: 'x' }).expect(400);

    expect(res.body.statusCode).toBe(400);
    expect(res.body.message).toEqual(expect.any(Array));
  });

  it('GET /products returns a list', async () => {
    await createProduct(app);

    const res = await http(app).get('/products').expect(200);

    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThan(0);
  });

  it('GET /products?isActive=true filters active products', async () => {
    await createProduct(app);

    const res = await http(app)
      .get('/products')
      .query({ isActive: true })
      .expect(200);

    expect(Array.isArray(res.body)).toBe(true);
    for (const product of res.body as ProductResponse[]) {
      expect(product.isActive).toBe(true);
    }
  });

  it('GET /products?minPrice=&maxPrice= filters by price range', async () => {
    const product = await createProduct(app, { price: 150 });

    const res = await http(app)
      .get('/products')
      .query({ minPrice: 100, maxPrice: 200 })
      .expect(200);

    const ids = (res.body as ProductResponse[]).map((p) => p.id);
    expect(ids).toContain(product.id);
  });

  it('GET /products/:id returns one product', async () => {
    const product = await createProduct(app);

    const res = await http(app).get(`/products/${product.id}`).expect(200);

    expect(res.body).toEqual(
      expect.objectContaining({
        id: product.id,
        sku: product.sku,
        name: product.name,
        price: product.price,
      }),
    );
  });

  it('DELETE /products/:id deletes a product', async () => {
    const product = await createProduct(app);

    await http(app).delete(`/products/${product.id}`).expect(200);
    await http(app).get(`/products/${product.id}`).expect(404);
  });
});
