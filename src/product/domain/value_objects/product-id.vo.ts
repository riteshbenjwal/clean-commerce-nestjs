import { UniqueId } from '../../../shared/domain/value-objecs/unique-id.vo';

export class ProductId extends UniqueId {
  constructor(id?: string) {
    super(id);
  }
}
