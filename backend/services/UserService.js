import { UserRepository } from '../repositories/UserRepository.js';
import { v4 as uuidv4 } from 'uuid';
import bcrypt from 'bcryptjs';

export class UserService {
  constructor() {
    this.userRepo = new UserRepository();
  }

  async createUser({ tenantId, branchId, username, name, email, password, role }, db) {
    const id = uuidv4();
    const passwordHash = await bcrypt.hash(password, 10);
    await this.userRepo.createUser({ id, tenantId, branchId, username, name, email, passwordHash, role }, db);
    return { id, tenantId, branchId, username, name, email, role, status: 'active' };
  }

  async getUserByUsername(username) {
    return this.userRepo.getUserByUsername(username);
  }

  async getUsersByTenant(tenantId) {
    return this.userRepo.getUsersByTenant(tenantId);
  }

  async getUserById(id, tenantId) {
    return this.userRepo.getUserById(id, tenantId);
  }

  async updateUser(id, tenantId, updates) {
    return this.userRepo.updateUser(id, tenantId, updates);
  }

  async deleteUser(id, tenantId) {
    return this.userRepo.deleteUser(id, tenantId);
  }
}
