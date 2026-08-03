import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';

export type CustomerResponse = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  fullName: string;
  phone: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ProductResponse = {
  id: string;
  name: string;
  description: string;
  sku: string;
  price: number;
  currency: string;
  stock: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type OrderItemResponse = {
  id: string;
  productId: string;
  productName: string;
  unitPrice: number;
  currency: string;
  quantity: number;
  discount: number | null;
  subtotal: number;
};

export type OrderResponse = {
  id: string;
  customerId: string;
  status: string;
  items: OrderItemResponse[];
  totalAmount: number;
  totalCurrency: string;
  itemCount: number;
  trackingNumber: string | null;
  notes: string | null;
  shippingStreet: string;
  shippingCity: string;
  shippingState: string;
  shippingZipCode: string;
  shippingCountry: string;
  createdAt: string;
  updatedAt: string;
};

export function uniqueSuffix(): string {
  return `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
}

export function http(app: INestApplication<App>) {
  return request(app.getHttpServer());
}

export async function registerCustomer(
  app: INestApplication<App>,
  overrides: Partial<{
    email: string;
    firstName: string;
    lastName: string;
    phone: string;
  }> = {},
): Promise<CustomerResponse> {
  const suffix = uniqueSuffix();
  const body = {
    email: overrides.email ?? `e2e.customer.${suffix}@example.com`,
    firstName: overrides.firstName ?? 'E2E',
    lastName: overrides.lastName ?? 'Customer',
    phone: overrides.phone ?? '+919876543210',
  };

  await http(app).post('/customers').send(body).expect(201);

  const list = await http(app).get('/customers').expect(200);
  const customer = (list.body as CustomerResponse[]).find(
    (c) => c.email === body.email,
  );

  if (!customer) {
    throw new Error(`Customer not found after register: ${body.email}`);
  }

  return customer;
}

export async function createProduct(
  app: INestApplication<App>,
  overrides: Partial<{
    name: string;
    description: string;
    sku: string;
    price: number;
    currency: string;
    stock: number;
  }> = {},
): Promise<ProductResponse> {
  const suffix = uniqueSuffix();
  const body = {
    name: overrides.name ?? `E2E Product ${suffix}`,
    description: overrides.description ?? 'Created by e2e HTTP tests',
    sku: overrides.sku ?? `E2E-${suffix}`,
    price: overrides.price ?? 99.99,
    currency: overrides.currency ?? 'USD',
    stock: overrides.stock ?? 25,
  };

  await http(app).post('/products').send(body).expect(201);

  const list = await http(app).get('/products').expect(200);
  const product = (list.body as ProductResponse[]).find(
    (p) => p.sku === body.sku,
  );

  if (!product) {
    throw new Error(`Product not found after create: ${body.sku}`);
  }

  return product;
}

export async function placeOrder(
  app: INestApplication<App>,
  input: {
    customerId: string;
    items: Array<{
      productId: string;
      productName: string;
      unitPrice: number;
      currency?: string;
      quantity: number;
      discount?: number;
    }>;
    shippingStreet?: string;
    shippingCity?: string;
    shippingState?: string;
    shippingZipCode?: string;
    shippingCountry?: string;
  },
): Promise<OrderResponse> {
  const body = {
    customerId: input.customerId,
    items: input.items,
    shippingStreet: input.shippingStreet ?? '123 Test Street',
    shippingCity: input.shippingCity ?? 'Austin',
    shippingState: input.shippingState ?? 'TX',
    shippingZipCode: input.shippingZipCode ?? '78701',
    shippingCountry: input.shippingCountry ?? 'US',
  };

  await http(app).post('/orders').send(body).expect(201);

  const list = await http(app)
    .get('/orders')
    .query({ customerId: input.customerId })
    .expect(200);

  const orders = list.body as OrderResponse[];
  const order = [...orders].sort(
    (a, b) =>
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  )[0];

  if (!order) {
    throw new Error('Order not found after place');
  }

  return order;
}
