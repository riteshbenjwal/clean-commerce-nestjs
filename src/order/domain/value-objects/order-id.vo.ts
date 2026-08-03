import { UniqueId } from '../../../shared/domain/value-objecs/unique-id.vo';

export class OrderId extends UniqueId {
  constructor(id?: string) {
    super(id);
  }
}
