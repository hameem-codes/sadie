/**
 * ADRAB / SADIE Backend — Knowledge Documents & Rubric Reference Service
 *
 * Provides access to standardized institutional protocols, cephalometric norms,
 * and clinical rubric guidelines.
 *
 * Safety Invariant:
 * These criteria and versions serve solely as reference documentation for authorized
 * clinician review and Delphi panel evaluation. They MUST NOT be utilized by the
 * backend to execute automated outcome scoring or patient grading.
 */

import { IDatabaseAdapter } from '../types/database.js';
import { getDatabaseAdapter } from '../db/index.js';
import {
  KnowledgeDocument,
  RubricCriterion,
  RubricVersion,
} from '../../src/types/index.js';
import { NotFoundError } from '../middleware/error-handler.js';

export class KnowledgeRubricService {
  private db: IDatabaseAdapter;

  constructor(db?: IDatabaseAdapter) {
    this.db = db || getDatabaseAdapter();
  }

  /**
   * Retrieves all reference knowledge documents
   */
  public async listKnowledgeDocs(): Promise<KnowledgeDocument[]> {
    return await this.db.listKnowledgeDocs();
  }

  /**
   * Retrieves a single knowledge document by ID
   */
  public async getKnowledgeDocById(id: string): Promise<KnowledgeDocument> {
    const doc = await this.db.getKnowledgeDocById(id);
    if (!doc) {
      throw new NotFoundError(`Knowledge document "${id}" was not found.`);
    }
    return doc;
  }

  /**
   * Retrieves the catalog of clinical rubric criteria
   * (Reference documentation only)
   */
  public async listRubricCriteria(): Promise<RubricCriterion[]> {
    return await this.db.listRubricCriteria();
  }

  /**
   * Retrieves the release history and changelog of rubric versions
   */
  public async listRubricVersions(): Promise<RubricVersion[]> {
    return await this.db.listRubricVersions();
  }
}

let defaultKnowledgeService: KnowledgeRubricService | null = null;

export function getKnowledgeRubricService(db?: IDatabaseAdapter): KnowledgeRubricService {
  if (db) {
    return new KnowledgeRubricService(db);
  }
  if (!defaultKnowledgeService) {
    defaultKnowledgeService = new KnowledgeRubricService();
  }
  return defaultKnowledgeService;
}

