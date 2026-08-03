/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { Inject, Injectable } from '@nestjs/common';
import { Collection, Db } from 'mongodb';
import { MONGO_DB } from '../../../shared/infrastructure/database/mongodb/mongo.provider';
import { CustomerRepositoryPort } from '../../application/ports/customer.respository.port';
import { Customer } from '../../domain/entities/customer.entity';
import { CustomerId } from '../../domain/value-objects/customer-id.vo';
import { Email } from '../../domain/value-objects/email.vo';

interface CustomerDocument {
  _id: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class MongoCustomerRepository implements CustomerRepositoryPort {
  private readonly collection: Collection<CustomerDocument>;

  constructor(@Inject(MONGO_DB) private readonly db: Db) {
    this.collection = this.db.collection<CustomerDocument>('customers');
  }

  async save(customer: Customer): Promise<void> {
    const doc = MongoCustomerRepository.toPersistence(customer);

    await this.collection.updateOne(
      { _id: doc._id },
      { $set: doc },
      { upsert: true },
    );
  }

  async findById(id: CustomerId): Promise<Customer | null> {
    const doc = await this.collection.findOne({ _id: id.getValue() });

    if (!doc) return null;

    return MongoCustomerRepository.toDomain(doc);
  }

  async findByEmail(email: Email): Promise<Customer | null> {
    const doc = await this.collection.findOne({ email: email.getValue() });

    if (!doc) return null;

    return MongoCustomerRepository.toDomain(doc);
  }

  async findAll(): Promise<Customer[]> {
    const docs = await this.collection.find().toArray();

    return docs.map(MongoCustomerRepository.toDomain);
  }

  async delete(id: CustomerId): Promise<void> {
    await this.collection.deleteOne({ _id: id.getValue() });
  }

  private static toDomain(doc: CustomerDocument): Customer {
    return Customer.reconstitute({
      id: new CustomerId(doc._id),
      email: Email.create(doc.email),
      firstName: doc.firstName,
      lastName: doc.lastName,
      phone: doc.phone,
      isActive: doc.isActive,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    });
  }

  private static toPersistence(customer: Customer): CustomerDocument {
    return {
      _id: customer.getId().getValue(),
      email: customer.getEmail().getValue(),
      firstName: customer.getFirstName(),
      lastName: customer.getLastName(),
      phone: customer.getPhone(),
      isActive: customer.getIsActive(),
      createdAt: customer.getCreatedAt(),
      updatedAt: customer.getUpdatedAt(),
    };
  }
}
