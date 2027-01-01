/**
 * ADRAB / SADIE Backend — Case Management Service
 *
 * Implements clinical case business logic, comprehensive input validation,
 * case-level authorization, duplicate detection, and audit logging.
 *
 * Safety Invariant: Strict prohibition on storing or calculating clinical scores,
 * rubric grades, healing classifications, or predictions.
 */

import { CaseItem } from '../../src/types/index.js';
import {
  AuthUser,
  BadRequestError,
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
  ConflictError,
} from '../types/api.js';
import { IDatabaseAdapter, CaseFilter } from '../types/database.js';
import { getDatabaseAdapter } from '../db/index.js';

export const VALID_PROCEDURES = [
  'Le Fort I Osteotomy',
  'BSSO (Bilateral Sagittal Split)',
  'Bimaxillary Osteotomy',
  'Genioplasty',
  'ZMC Fracture Repair',
  'Mandibular Reconstruction (Fibula)',
  'Distraction Osteogenesis',
  'TMJ Alloplastic Replacement',
  'SARPE (Palatal Expansion)',
];

export const VALID_STAGES = [
  'Pre-Operative Planning',
  'Immediate Post-Op (24-48h)',
  'Early Follow-up (6 Weeks)',
  'Intermediate (6 Months)',
  'Final Review (12 Months)',
];

export const VALID_GENDERS = ['Female', 'Male', 'Other'];

export class CasesService {
  private db: IDatabaseAdapter;

  constructor(db?: IDatabaseAdapter) {
    this.db = db || getDatabaseAdapter();
  }

  /**
   * Enforces case-level view authorization using stable user IDs (never substring name matching)
   */
  public canViewCase(c: CaseItem, user: AuthUser): boolean {
    if (user.role === 'Chief Surgeon' || user.role === 'Data Administrator' || user.role === 'Administrator') {
      return true;
    }
    if (c.ownerId === user.id || (c.primarySurgeonId && c.primarySurgeonId === user.id)) {
      return true;
    }
    if (c.sharedWithIds?.includes(user.id) || c.editableByIds?.includes(user.id)) {
      return true;
    }
    if (c.isShared) {
      return true;
    }
    return false;
  }

  /**
   * Enforces case-level update authorization using explicit ownership, assignment, or edit membership
   */
  public canUpdateCase(c: CaseItem, user: AuthUser): boolean {
    if (user.role === 'Chief Surgeon' || user.role === 'Data Administrator' || user.role === 'Administrator') {
      return true;
    }
    if (c.ownerId === user.id || (c.primarySurgeonId && c.primarySurgeonId === user.id)) {
      return true;
    }
    if (c.editableByIds?.includes(user.id)) {
      return true;
    }
    return false;
  }

  /**
   * Enforces case-level delete/archive authorization
   */
  public canDeleteCase(c: CaseItem, user: AuthUser): boolean {
    if (user.role === 'Chief Surgeon' || user.role === 'Data Administrator' || user.role === 'Administrator') {
      return true;
    }
    if (c.ownerId === user.id) {
      return true;
    }
    return false;
  }

  /**
   * Lists cases accessible to the authenticated user
   */
  public async listCases(filter: CaseFilter = {}, user: AuthUser): Promise<CaseItem[]> {
    if (!user || !user.id) {
      throw new UnauthorizedError('Authentication required to list clinical cases.');
    }

    const allMatching = await this.db.list(filter);
    // Filter down to only cases accessible by this user
    return allMatching.filter((c) => this.canViewCase(c, user));
  }

  /**
   * Retrieves single case details by ID
   */
  public async getCaseById(id: string, user: AuthUser): Promise<CaseItem> {
    if (!id || typeof id !== 'string') {
      throw new BadRequestError('Case ID must be a non-empty string.');
    }
    if (!user || !user.id) {
      throw new UnauthorizedError('Authentication required to view case details.');
    }

    const found = await this.db.getById(id);
    if (!found) {
      throw new NotFoundError(`Case with ID "${id}" was not found.`);
    }

    if (!this.canViewCase(found, user)) {
      throw new ForbiddenError(
        `Access denied. You do not have authorization to view case "${id}". Role: "${user.role}".`
      );
    }

    return found;
  }

  /**
   * Creates a new surgical case record
   */
  public async createCase(input: Partial<CaseItem>, user: AuthUser): Promise<CaseItem> {
    if (!user || !user.id) {
      throw new UnauthorizedError('Authentication required to create a case.');
    }

    // Role check: Only surgical team members or administrators can create cases
    const allowedCreators = ['Chief Surgeon', 'Attending Surgeon', 'Fellow', 'Senior Resident', 'Data Administrator'];
    if (!allowedCreators.includes(user.role)) {
      throw new ForbiddenError(
        `Role "${user.role}" is not authorized to create surgical cases. Required: [${allowedCreators.join(', ')}].`
      );
    }

    this.validateCaseInput(input, true);

    // Check duplicate case number if one is provided
    if (input.caseNumber) {
      const existing = await this.db.getByCaseNumber(input.caseNumber);
      if (existing) {
        throw new ConflictError(`Case with number "${input.caseNumber}" already exists.`);
      }
    }

    const toInsert: Partial<CaseItem> = {
      ...input,
      ownerId: user.id,
      primarySurgeonId: input.primarySurgeonId || user.id,
      primarySurgeon: input.primarySurgeon || user.name,
      status: 'draft',
      // Explicitly reject/strip clinical scores or predictions
      score: undefined,
      confidenceInterval: undefined,
      domainScores: [],
    };

    return await this.db.insert(toInsert, user.id);
  }

  /**
   * Updates an existing case record
   */
  public async updateCase(id: string, patch: Partial<CaseItem>, user: AuthUser): Promise<CaseItem> {
    if (!id || typeof id !== 'string') {
      throw new BadRequestError('Case ID must be a non-empty string.');
    }
    if (!user || !user.id) {
      throw new UnauthorizedError('Authentication required to update a case.');
    }

    const existing = await this.db.getById(id);
    if (!existing) {
      throw new NotFoundError(`Case with ID "${id}" was not found.`);
    }

    if (!this.canUpdateCase(existing, user)) {
      throw new ForbiddenError(
        `Access denied. User "${user.name}" (${user.role}) is not authorized to update case "${id}".`
      );
    }

    this.validateCaseInput(patch, false);

    // Check duplicate case number if case number is being changed
    if (patch.caseNumber && patch.caseNumber !== existing.caseNumber) {
      const collision = await this.db.getByCaseNumber(patch.caseNumber);
      if (collision && collision.id !== id) {
        throw new ConflictError(`Case with number "${patch.caseNumber}" already exists.`);
      }
    }

    // Explicitly reject/strip any clinical scoring fields
    const sanitizedPatch = { ...patch };
    delete sanitizedPatch.score;
    delete sanitizedPatch.confidenceInterval;
    delete sanitizedPatch.domainScores;

    return await this.db.update(id, sanitizedPatch, user.id);
  }

  /**
   * Deletes (or soft-deletes) a case record
   */
  public async deleteCase(id: string, user: AuthUser): Promise<boolean> {
    if (!id || typeof id !== 'string') {
      throw new BadRequestError('Case ID must be a non-empty string.');
    }
    if (!user || !user.id) {
      throw new UnauthorizedError('Authentication required to delete a case.');
    }

    const existing = await this.db.getById(id);
    if (!existing) {
      throw new NotFoundError(`Case with ID "${id}" was not found.`);
    }

    if (!this.canDeleteCase(existing, user)) {
      throw new ForbiddenError(
        `Access denied. Only the case owner or surgical leadership may delete case "${id}". Current role: "${user.role}".`
      );
    }

    return await this.db.delete(id, user.id);
  }

  /**
   * Duplicates an existing case as a new draft
   */
  public async duplicateCase(id: string, user: AuthUser): Promise<CaseItem> {
    if (!id || typeof id !== 'string') {
      throw new BadRequestError('Case ID must be a non-empty string.');
    }
    const source = await this.getCaseById(id, user);

    const dupCaseNumber = `${source.caseNumber}-COPY-${Math.floor(100 + Math.random() * 900)}`;
    const cloned: Partial<CaseItem> = {
      ...source,
      id: undefined,
      caseNumber: dupCaseNumber,
      patientName: `${source.patientName} (Copy)`,
      status: 'draft',
      ownerId: user.id,
      primarySurgeon: user.name,
      lastUpdated: 'Just now',
      score: undefined,
      confidenceInterval: undefined,
      domainScores: [],
    };

    return this.createCase(cloned, user);
  }

  /**
   * Input validator for case fields
   */
  private validateCaseInput(input: Partial<CaseItem>, isCreate = false): void {
    if (!input || typeof input !== 'object') {
      throw new BadRequestError('Input payload must be a JSON object.');
    }

    // Guardrail Check: Reject any attempt to provide clinical score or predictions
    if (input.score !== undefined || input.confidenceInterval !== undefined) {
      throw new BadRequestError(
        'SECURITY GUARDRAIL: Clinical scores and predictions cannot be supplied or stored directly.'
      );
    }

    if (isCreate) {
      if (!input.procedure || typeof input.procedure !== 'string' || input.procedure.trim().length === 0) {
        throw new BadRequestError('Field "procedure" is required and cannot be empty.');
      }
      if (!input.patientName || typeof input.patientName !== 'string' || input.patientName.trim().length === 0) {
        throw new BadRequestError('Field "patientName" is required.');
      }
    }

    if (input.age !== undefined) {
      if (typeof input.age !== 'number' || input.age < 0 || input.age > 130) {
        throw new BadRequestError('Field "age" must be a valid integer between 0 and 130.');
      }
    }

    if (input.gender !== undefined) {
      if (!VALID_GENDERS.includes(input.gender)) {
        throw new BadRequestError(
          `Field "gender" must be one of: [${VALID_GENDERS.join(', ')}]. Received: "${input.gender}".`
        );
      }
    }

    if (input.stage !== undefined) {
      if (!VALID_STAGES.includes(input.stage) && typeof input.stage !== 'string') {
        throw new BadRequestError('Invalid surgical "stage" value.');
      }
    }
  }
}

// Default singleton
let defaultServiceInstance: CasesService | null = null;

export function getCasesService(db?: IDatabaseAdapter): CasesService {
  if (db) {
    return new CasesService(db);
  }
  if (!defaultServiceInstance) {
    defaultServiceInstance = new CasesService();
  }
  return defaultServiceInstance;
}

