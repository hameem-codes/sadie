/**
 * ADRAB / SADIE Backend — Users & Access Service
 *
 * Implements user management, invitations, role assignments, and status toggles.
 * Enforces role-based authorization: only Chief Surgeons and Administrators can
 * manage team credentials.
 */

import { IDatabaseAdapter } from '../types/database.js';
import { getDatabaseAdapter } from '../db/index.js';
import { UserItem } from '../../src/types/index.js';
import { AuthUser, UserRole } from '../types/api.js';
import {
  BadRequestError,
  NotFoundError,
  ConflictError,
  ForbiddenError,
} from '../middleware/error-handler.js';

export class UsersService {
  private db: IDatabaseAdapter;

  constructor(db?: IDatabaseAdapter) {
    this.db = db || getDatabaseAdapter();
  }

  /**
   * Lists all users in the clinical unit
   */
  public async listUsers(_actor: AuthUser): Promise<UserItem[]> {
    return await this.db.listUsers();
  }

  /**
   * Retrieves a single user by ID
   */
  public async getUserById(id: string, _actor: AuthUser): Promise<UserItem> {
    const user = await this.db.getUserById(id);
    if (!user) {
      throw new NotFoundError(`User with ID "${id}" was not found.`);
    }
    return user;
  }

  private isUserAdmin(actor: AuthUser): boolean {
    return (
      actor.role === 'Chief Surgeon' ||
      actor.role === 'Administrator' ||
      actor.role === 'Data Administrator'
    );
  }

  /**
   * Invites or creates a new clinical user
   */
  public async inviteUser(
    userData: Partial<UserItem>,
    actor: AuthUser
  ): Promise<UserItem> {
    // Check permission: Chief Surgeon or Administrator can invite
    if (!this.isUserAdmin(actor)) {
      throw new ForbiddenError(
        'Only Chief Surgeons or Administrators may invite or provision new users.'
      );
    }

    if (!userData.email || !userData.email.includes('@')) {
      throw new BadRequestError('A valid institutional email address is required.');
    }

    const existing = await this.db.getUserByEmail(userData.email);
    if (existing) {
      throw new ConflictError(`User with email "${userData.email}" already exists.`);
    }

    const validRoles: UserRole[] = [
      'Chief Surgeon',
      'Attending Surgeon',
      'Fellow',
      'Resident',
      'Oral Radiologist',
      'Administrator',
    ];

    if (userData.role && !validRoles.includes(userData.role as UserRole)) {
      throw new BadRequestError(`Invalid clinical role "${userData.role}".`);
    }

    return await this.db.insertUser({
      name: userData.name || 'Invited Clinician',
      email: userData.email.toLowerCase().trim(),
      role: (userData.role as UserItem['role']) || 'Resident',
      status: 'Active',
      department: userData.department || 'Oral & Maxillofacial Surgery',
      casesCount: 0,
      lastActive: 'Just invited',
      avatarUrl: userData.avatarUrl,
    });
  }

  /**
   * Updates user metadata
   */
  public async updateUser(
    id: string,
    data: Partial<UserItem>,
    actor: AuthUser
  ): Promise<UserItem> {
    const existing = await this.db.getUserById(id);
    if (!existing) {
      throw new NotFoundError(`User with ID "${id}" was not found.`);
    }

    // Non-admin users may only update their own non-privileged profile fields
    if (!this.isUserAdmin(actor)) {
      if (actor.id !== id) {
        throw new ForbiddenError('Users may only update their own profile metadata.');
      }
      if (data.id !== undefined && data.id !== existing.id) {
        throw new ForbiddenError('Only Chief Surgeons or Administrators may modify user identity IDs.');
      }
      if (data.email !== undefined && data.email.toLowerCase() !== existing.email.toLowerCase()) {
        throw new ForbiddenError('Only Chief Surgeons or Administrators may modify institutional email addresses.');
      }
      if (data.role !== undefined && data.role !== existing.role) {
        throw new ForbiddenError('Only Chief Surgeons or Administrators may change user roles.');
      }
      if (data.status !== undefined && data.status !== existing.status) {
        throw new ForbiddenError('Only Chief Surgeons or Administrators may change user status.');
      }
    }

    // If changing email, check uniqueness
    if (data.email && data.email.toLowerCase() !== existing.email.toLowerCase()) {
      const emailCollision = await this.db.getUserByEmail(data.email);
      if (emailCollision && emailCollision.id !== id) {
        throw new ConflictError(`Email "${data.email}" is already in use by another user.`);
      }
    }

    return await this.db.updateUser(id, data);
  }

  /**
   * Toggles user status between Active and Suspended
   */
  public async toggleUserStatus(id: string, actor: AuthUser): Promise<UserItem> {
    if (!this.isUserAdmin(actor)) {
      throw new ForbiddenError(
        'Only Chief Surgeons or Administrators may alter user activation status.'
      );
    }

    if (actor.id === id) {
      throw new BadRequestError('Administrators cannot suspend their own account.');
    }

    const existing = await this.db.getUserById(id);
    if (!existing) {
      throw new NotFoundError(`User with ID "${id}" was not found.`);
    }

    return await this.db.toggleUserStatus(id);
  }
}

let defaultUsersService: UsersService | null = null;

export function getUsersService(db?: IDatabaseAdapter): UsersService {
  if (db) {
    return new UsersService(db);
  }
  if (!defaultUsersService) {
    defaultUsersService = new UsersService();
  }
  return defaultUsersService;
}

