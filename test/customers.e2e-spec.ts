import { INestApplication } from '@nestjs/common';
import { App } from 'supertest/types';
import { createTestApp } from './helpers/create-test-app';
import {
  CustomerResponse,
  http,
  registerCustomer,
  uniqueSuffix,
} from './helpers/api.helper';

describe('Customers API (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createTestApp();
  }, 60000);

  afterAll(async () => {
    await app.close();
  });

  it('POST /customers registers a customer', async () => {
    const email = `e2e.register.${uniqueSuffix()}@example.com`;

    await http(app)
      .post('/customers')
      .send({
        email,
        firstName: 'Ada',
        lastName: 'Lovelace',
        phone: '+911234567890',
      })
      .expect(201);

    const list = await http(app).get('/customers').expect(200);
    const created = (list.body as CustomerResponse[]).find(
      (c) => c.email === email,
    );

    expect(created).toBeDefined();
    expect(created!.firstName).toBe('Ada');
    expect(created!.lastName).toBe('Lovelace');
    expect(created!.fullName).toBe('Ada Lovelace');
  });

  it('POST /customers rejects invalid body', async () => {
    const res = await http(app).post('/customers').send({}).expect(400);

    expect(res.body.message).toEqual(expect.any(Array));
    expect(res.body.statusCode).toBe(400);
  });

  it('GET /customers returns a list', async () => {
    await registerCustomer(app);

    const res = await http(app).get('/customers').expect(200);

    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThan(0);
    expect(res.body[0]).toEqual(
      expect.objectContaining({
        id: expect.any(String),
        email: expect.any(String),
        firstName: expect.any(String),
        lastName: expect.any(String),
      }),
    );
  });

  it('GET /customers/:id returns one customer', async () => {
    const customer = await registerCustomer(app);

    const res = await http(app).get(`/customers/${customer.id}`).expect(200);

    expect(res.body).toEqual(
      expect.objectContaining({
        id: customer.id,
        email: customer.email,
        fullName: customer.fullName,
      }),
    );
  });

  it('GET /customers/:id returns 400 for non-uuid id', async () => {
    await http(app).get('/customers/not-a-uuid').expect(400);
  });

  it('DELETE /customers/:id deletes a customer', async () => {
    const customer = await registerCustomer(app);

    await http(app).delete(`/customers/${customer.id}`).expect(200);
    await http(app).get(`/customers/${customer.id}`).expect(404);
  });
});
