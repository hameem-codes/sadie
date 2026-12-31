/**
 * ADRAB / SADIE Backend — SQLite Database Persistence for Case Management
 *
 * Implements persistent SQL storage using Node.js built-in `node:sqlite`.
 * Supports full CRUD, unique constraints, transactional audit logging,
 * and automated initialization.
 *
 * Safety Invariant: Does NOT store or compute clinical scores, rubric grades,
 * or predictions.
 */

import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import {
  CaseItem,
  MeasurementItem,
  CaseFile,
  FindingEvidence,
  UserItem,
  KnowledgeDocument,
  RubricCriterion,
  RubricVersion,
  CopilotConversation,
  CopilotMessage,
  ImagingJobType,
  ImagingJobStatus,
  ImagingScanEpoch,
  ImagingHumanReviewStatus,
} from '../../src/types/index.js';
import {
  ClinicalExaminationRecord,
  PatientQuestionnaireRecord,
  RadiologicalObservationRecord,
  VerificationStatus,
} from '../types/clinical-records.js';
import {
  ResearchDocument,
  ResearchChunk,
  CitationItem,
  ResearchCorpusStats,
  AccessLevel,
  DocumentType,
} from '../types/research-ai.js';
import {
  IDatabaseAdapter,
  StoredFileRecord,
  UploadSessionRecord,
  ChecksumVerificationStatus,
  StorageProvider,
  FileAvailabilityStatus,
  ImagingJobRecord,
  ClaimImagingJobInput,
} from '../types/database.js';
import {
  AppError,
  NotFoundError,
  ConflictError,
} from '../types/api.js';

export interface CaseFilter {
  search?: string;
  tab?: 'all' | 'mine' | 'shared';
  status?: string;
  procedure?: string;
  currentUserId?: string;
  includeArchived?: boolean;
}

export class CasesDatabase implements IDatabaseAdapter {
  public readonly driver = 'sqlite' as const;
  private db: DatabaseSync;
  private dbPath: string;

  constructor(dbPath = 'data/adrab_cases.sqlite') {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      const dir = path.dirname(dbPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    }
    this.db = new DatabaseSync(dbPath);
    this.init();
  }

  public getDbInstance(): DatabaseSync {
    return this.db;
  }

  /**
   * Initializes SQLite tables, indexes, and initial seeds
   */
  public init(): void {
    if (this.dbPath !== ':memory:') {
      try {
        this.db.exec('PRAGMA journal_mode = WAL;');
        this.db.exec('PRAGMA busy_timeout = 5000;');
      } catch {
        // Ignored if unsupported in certain runtimes
      }
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS cases (
        id TEXT PRIMARY KEY,
        case_number TEXT NOT NULL UNIQUE,
        patient_name TEXT NOT NULL,
        patient_id TEXT NOT NULL,
        age INTEGER,
        gender TEXT,
        procedure TEXT NOT NULL,
        stage TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        last_updated TEXT NOT NULL,
        surgery_date TEXT,
        primary_surgeon TEXT,
        evaluator TEXT,
        owner_id TEXT NOT NULL,
        is_shared INTEGER NOT NULL DEFAULT 0,
        needs_attention INTEGER NOT NULL DEFAULT 0,
        attention_reason TEXT,
        notes TEXT,
        metadata TEXT,
        is_archived INTEGER NOT NULL DEFAULT 0,
        is_deleted INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS case_measurements (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        name TEXT,
        landmark TEXT,
        pre_op REAL,
        post_op REAL,
        change REAL,
        unit TEXT,
        expected_range_min REAL,
        expected_range_max REAL,
        status TEXT,
        category TEXT,
        notes TEXT,
        FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS case_files (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        name TEXT,
        type TEXT,
        size TEXT,
        size_bytes INTEGER DEFAULT 0,
        mime_type TEXT,
        storage_path TEXT,
        storage_provider TEXT DEFAULT 'local',
        bucket_name TEXT DEFAULT 'case-files',
        sha256_hash TEXT,
        checksum_verification_status TEXT DEFAULT 'unverified',
        status TEXT DEFAULT 'available',
        uploader_id TEXT,
        upload_date TEXT,
        url TEXT,
        view_type TEXT,
        is_key_imaging INTEGER DEFAULT 0,
        created_at TEXT,
        FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS file_upload_sessions (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        uploader_id TEXT NOT NULL,
        filename TEXT NOT NULL,
        file_type TEXT NOT NULL,
        declared_size_bytes INTEGER NOT NULL,
        mime_type TEXT NOT NULL,
        storage_path TEXT NOT NULL,
        bucket_name TEXT NOT NULL DEFAULT 'case-files',
        upload_token TEXT,
        signed_upload_url TEXT,
        upload_method TEXT NOT NULL DEFAULT 'signed-put',
        status TEXT NOT NULL DEFAULT 'pending',
        client_declared_sha256 TEXT,
        is_key_imaging INTEGER NOT NULL DEFAULT 0,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        confirmed_at TEXT,
        FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_upload_sessions_case ON file_upload_sessions(case_id);
      CREATE INDEX IF NOT EXISTS idx_upload_sessions_status ON file_upload_sessions(status);

      CREATE TABLE IF NOT EXISTS case_audit_logs (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        action TEXT NOT NULL,
        details TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_cases_owner ON cases(owner_id);
      CREATE INDEX IF NOT EXISTS idx_cases_number ON cases(case_number);
      CREATE INDEX IF NOT EXISTS idx_cases_status ON cases(status);
      CREATE INDEX IF NOT EXISTS idx_cases_deleted ON cases(is_deleted);
      CREATE INDEX IF NOT EXISTS idx_measurements_case ON case_measurements(case_id);
      CREATE INDEX IF NOT EXISTS idx_files_case ON case_files(case_id);
      CREATE INDEX IF NOT EXISTS idx_audit_case ON case_audit_logs(case_id);

      CREATE TABLE IF NOT EXISTS raw_clinical_examinations (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        examiner_id TEXT NOT NULL,
        examiner_name TEXT,
        examiner_role TEXT,
        exam_date TEXT NOT NULL,
        clinical_stage TEXT NOT NULL,
        domain TEXT NOT NULL,
        notes TEXT,
        epistemic_state TEXT NOT NULL DEFAULT 'observed',
        state_reason TEXT,
        findings_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS raw_patient_questionnaires (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        instrument_name TEXT NOT NULL,
        instrument_version TEXT NOT NULL DEFAULT '1.0',
        respondent_type TEXT NOT NULL DEFAULT 'patient',
        completion_date TEXT NOT NULL,
        responses_json TEXT NOT NULL,
        epistemic_state TEXT NOT NULL DEFAULT 'observed',
        recorded_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS raw_radiological_observations (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        anatomical_region TEXT NOT NULL,
        observation_text TEXT NOT NULL,
        observation_source TEXT NOT NULL,
        observation_method TEXT NOT NULL,
        imaging_file_id TEXT,
        measurement_value REAL,
        measurement_unit TEXT,
        reference_range_min REAL,
        reference_range_max REAL,
        epistemic_state TEXT NOT NULL DEFAULT 'observed',
        epistemic_notes TEXT,
        recorded_by TEXT NOT NULL,
        reviewer_id TEXT,
        reviewer_role TEXT,
        review_timestamp TEXT,
        verification_status TEXT NOT NULL DEFAULT 'pending_review',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_raw_exams_case ON raw_clinical_examinations(case_id);
      CREATE INDEX IF NOT EXISTS idx_raw_quest_case ON raw_patient_questionnaires(case_id);
      CREATE INDEX IF NOT EXISTS idx_raw_rad_case ON raw_radiological_observations(case_id);
      CREATE INDEX IF NOT EXISTS idx_raw_rad_verif ON raw_radiological_observations(verification_status);

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        role TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'Active',
        department TEXT NOT NULL DEFAULT 'Oral & Maxillofacial Surgery',
        cases_count INTEGER NOT NULL DEFAULT 0,
        last_active TEXT NOT NULL,
        avatar_url TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS knowledge_documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        version TEXT NOT NULL,
        last_updated TEXT NOT NULL,
        pages INTEGER NOT NULL DEFAULT 1,
        author TEXT NOT NULL,
        summary TEXT NOT NULL,
        download_url TEXT,
        content_markdown TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS rubric_criteria (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        domain TEXT NOT NULL,
        weight REAL NOT NULL,
        target_range TEXT NOT NULL,
        tolerance_mm REAL NOT NULL,
        description TEXT NOT NULL,
        updated_in_version TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS rubric_versions (
        version TEXT PRIMARY KEY,
        release_date TEXT NOT NULL,
        status TEXT NOT NULL,
        changelog_json TEXT NOT NULL DEFAULT '[]',
        reviewed_by TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS copilot_conversations (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        case_id TEXT,
        case_name TEXT,
        owner_id TEXT NOT NULL DEFAULT 'usr-1',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS copilot_messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        user_name TEXT,
        user_role TEXT,
        case_context_id TEXT,
        thinking_trace_json TEXT,
        clinical_dossier_json TEXT,
        sources_json TEXT,
        nested_card_json TEXT,
        suggestions_json TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (conversation_id) REFERENCES copilot_conversations(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
      CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
      CREATE INDEX IF NOT EXISTS idx_knowledge_docs_cat ON knowledge_documents(category);
      CREATE INDEX IF NOT EXISTS idx_rubric_crit_code ON rubric_criteria(code);
      CREATE INDEX IF NOT EXISTS idx_rubric_crit_domain ON rubric_criteria(domain);
      CREATE INDEX IF NOT EXISTS idx_copilot_convos_case ON copilot_conversations(case_id);
      CREATE INDEX IF NOT EXISTS idx_copilot_convos_owner ON copilot_conversations(owner_id);
      CREATE INDEX IF NOT EXISTS idx_copilot_msgs_convo ON copilot_messages(conversation_id);

      CREATE TABLE IF NOT EXISTS raw_clinical_examinations (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        examiner_id TEXT NOT NULL,
        examiner_name TEXT,
        examiner_role TEXT,
        exam_date TEXT NOT NULL,
        clinical_stage TEXT NOT NULL,
        domain TEXT NOT NULL,
        notes TEXT,
        epistemic_state TEXT NOT NULL DEFAULT 'observed',
        state_reason TEXT,
        findings_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS raw_patient_questionnaires (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        instrument_name TEXT NOT NULL,
        instrument_version TEXT NOT NULL DEFAULT '1.0',
        respondent_type TEXT NOT NULL DEFAULT 'patient',
        completion_date TEXT NOT NULL,
        responses_json TEXT NOT NULL,
        epistemic_state TEXT NOT NULL DEFAULT 'observed',
        recorded_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS raw_radiological_observations (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        anatomical_region TEXT NOT NULL,
        observation_text TEXT NOT NULL,
        observation_source TEXT NOT NULL,
        observation_method TEXT NOT NULL,
        imaging_file_id TEXT,
        measurement_value REAL,
        measurement_unit TEXT,
        reference_range_min REAL,
        reference_range_max REAL,
        epistemic_state TEXT NOT NULL DEFAULT 'observed',
        epistemic_notes TEXT,
        recorded_by TEXT NOT NULL,
        reviewer_id TEXT,
        reviewer_role TEXT,
        review_timestamp TEXT,
        verification_status TEXT NOT NULL DEFAULT 'pending_review',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_raw_exams_case ON raw_clinical_examinations(case_id);
      CREATE INDEX IF NOT EXISTS idx_raw_quest_case ON raw_patient_questionnaires(case_id);
      CREATE INDEX IF NOT EXISTS idx_raw_rad_case ON raw_radiological_observations(case_id);
      CREATE INDEX IF NOT EXISTS idx_raw_rad_verif ON raw_radiological_observations(verification_status);

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        role TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'Active',
        department TEXT NOT NULL DEFAULT 'Oral & Maxillofacial Surgery',
        cases_count INTEGER NOT NULL DEFAULT 0,
        last_active TEXT NOT NULL,
        avatar_url TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS knowledge_documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        version TEXT NOT NULL,
        last_updated TEXT NOT NULL,
        pages INTEGER NOT NULL DEFAULT 1,
        author TEXT NOT NULL,
        summary TEXT NOT NULL,
        download_url TEXT,
        content_markdown TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS rubric_criteria (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        domain TEXT NOT NULL,
        weight REAL NOT NULL,
        target_range TEXT NOT NULL,
        tolerance_mm REAL NOT NULL,
        description TEXT NOT NULL,
        updated_in_version TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS rubric_versions (
        version TEXT PRIMARY KEY,
        release_date TEXT NOT NULL,
        status TEXT NOT NULL,
        changelog_json TEXT NOT NULL DEFAULT '[]',
        reviewed_by TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS copilot_conversations (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        case_id TEXT,
        case_name TEXT,
        owner_id TEXT NOT NULL DEFAULT 'usr-1',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS copilot_messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        user_name TEXT,
        user_role TEXT,
        case_context_id TEXT,
        thinking_trace_json TEXT,
        clinical_dossier_json TEXT,
        sources_json TEXT,
        nested_card_json TEXT,
        suggestions_json TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (conversation_id) REFERENCES copilot_conversations(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
      CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
      CREATE INDEX IF NOT EXISTS idx_knowledge_docs_cat ON knowledge_documents(category);
      CREATE INDEX IF NOT EXISTS idx_rubric_crit_code ON rubric_criteria(code);
      CREATE INDEX IF NOT EXISTS idx_rubric_crit_domain ON rubric_criteria(domain);
      CREATE INDEX IF NOT EXISTS idx_copilot_convos_case ON copilot_conversations(case_id);
      CREATE INDEX IF NOT EXISTS idx_copilot_convos_owner ON copilot_conversations(owner_id);
      CREATE INDEX IF NOT EXISTS idx_copilot_msgs_convo ON copilot_messages(conversation_id);

      CREATE TABLE IF NOT EXISTS research_documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        authors_json TEXT NOT NULL DEFAULT '[]',
        publication_details_json TEXT NOT NULL DEFAULT '{}',
        document_type TEXT NOT NULL,
        access_level TEXT NOT NULL,
        verification_status TEXT NOT NULL,
        approved_for_ai INTEGER NOT NULL DEFAULT 0,
        file_path TEXT,
        abstract_text TEXT,
        governance_notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS research_document_chunks (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        section_title TEXT NOT NULL,
        page_start TEXT,
        page_end TEXT,
        content TEXT NOT NULL,
        keywords_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        FOREIGN KEY (document_id) REFERENCES research_documents(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS research_inquiry_logs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        query_text TEXT NOT NULL,
        evidence_found INTEGER NOT NULL,
        citation_count INTEGER NOT NULL,
        citations_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_research_docs_ai ON research_documents(approved_for_ai);
      CREATE INDEX IF NOT EXISTS idx_research_docs_access ON research_documents(access_level);
      CREATE INDEX IF NOT EXISTS idx_research_docs_verif ON research_documents(verification_status);
      CREATE INDEX IF NOT EXISTS idx_research_chunks_doc ON research_document_chunks(document_id);

      CREATE TABLE IF NOT EXISTS imaging_processing_jobs (
        id TEXT PRIMARY KEY,
        case_id TEXT NOT NULL,
        source_file_id TEXT NOT NULL,
        secondary_file_id TEXT,
        scan_epoch TEXT NOT NULL DEFAULT 'post_op',
        output_mesh_file_id TEXT,
        mirrored_mesh_file_id TEXT,
        job_type TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued',
        parameters_json TEXT NOT NULL DEFAULT '{}',
        result_contract_json TEXT,
        human_review_status TEXT NOT NULL DEFAULT 'AUTOMATED_EXTRACTION_UNCONFIRMED',
        worker_pipeline_version TEXT,
        worker_id TEXT,
        attempt_count INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        idempotency_key TEXT,
        completion_token_hash TEXT,
        lease_expires_at TEXT,
        result_persisted_at TEXT,
        error_code TEXT,
        error_message TEXT,
        requested_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        started_at TEXT,
        completed_at TEXT,
        FOREIGN KEY (case_id) REFERENCES cases(id) ON DELETE CASCADE,
        FOREIGN KEY (source_file_id) REFERENCES case_files(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_imaging_jobs_case ON imaging_processing_jobs(case_id);
      CREATE INDEX IF NOT EXISTS idx_imaging_jobs_status ON imaging_processing_jobs(status);
      CREATE INDEX IF NOT EXISTS idx_imaging_jobs_source ON imaging_processing_jobs(source_file_id);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_imaging_jobs_idemp ON imaging_processing_jobs(case_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
    `);

    try {
      this.db.exec(`
        ALTER TABLE case_files ADD COLUMN size_bytes INTEGER DEFAULT 0;
        ALTER TABLE case_files ADD COLUMN mime_type TEXT;
        ALTER TABLE case_files ADD COLUMN storage_path TEXT;
        ALTER TABLE case_files ADD COLUMN sha256_hash TEXT;
        ALTER TABLE case_files ADD COLUMN uploader_id TEXT;
        ALTER TABLE case_files ADD COLUMN created_at TEXT;
      `);
    } catch {
      // Columns already exist
    }

    // Safe SQLite column additions if tables already existed
    const caseFilesCols = this.db.prepare("PRAGMA table_info(case_files);").all() as { name: string }[];
    const colNames = new Set(caseFilesCols.map((c) => c.name));
    if (!colNames.has('storage_provider')) {
      this.db.exec("ALTER TABLE case_files ADD COLUMN storage_provider TEXT DEFAULT 'local';");
    }
    if (!colNames.has('bucket_name')) {
      this.db.exec("ALTER TABLE case_files ADD COLUMN bucket_name TEXT DEFAULT 'case-files';");
    }
    if (!colNames.has('checksum_verification_status')) {
      this.db.exec("ALTER TABLE case_files ADD COLUMN checksum_verification_status TEXT DEFAULT 'unverified';");
    }
    if (!colNames.has('status')) {
      this.db.exec("ALTER TABLE case_files ADD COLUMN status TEXT DEFAULT 'available';");
    }

    // Check if initial case seeding is needed
    const countRow = this.db.prepare('SELECT COUNT(*) as cnt FROM cases WHERE is_deleted = 0;').get() as { cnt: number };
    if (countRow.cnt === 0) {
      this.seedInitialData();
    }

    // Check if reference data seeding is needed (users, knowledge, rubrics, copilot)
    const userCount = this.db.prepare('SELECT COUNT(*) as cnt FROM users;').get() as { cnt: number };
    if (userCount.cnt === 0) {
      this.seedReferenceData();
    }

    // Check if research corpus seeding is needed
    const researchDocsCount = this.db.prepare('SELECT COUNT(*) as cnt FROM research_documents;').get() as { cnt: number };
    if (researchDocsCount.cnt === 0) {
      this.seedResearchCorpus();
    }
  }

  /**
   * Seeds database from backend/data/seed-cases.json if empty
   */
  private seedInitialData(): void {
    const seedPath = path.resolve('backend/data/seed-cases.json');
    if (!fs.existsSync(seedPath)) return;

    try {
      const raw = fs.readFileSync(seedPath, 'utf8');
      const seedCases: CaseItem[] = JSON.parse(raw);
      for (const c of seedCases) {
        this.insert(c, 'system-seeder');
      }
    } catch {
      // In case seed file cannot be loaded, continue with empty database
    }
  }

  /**
   * Seeds reference data (users, knowledge, rubrics, copilot) from backend/data/seed-reference.json
   */
  private seedReferenceData(): void {
    const seedPath = path.resolve('backend/data/seed-reference.json');
    if (!fs.existsSync(seedPath)) return;

    try {
      const raw = fs.readFileSync(seedPath, 'utf8');
      const ref = JSON.parse(raw);
      const nowIso = new Date().toISOString();

      if (Array.isArray(ref.users)) {
        const uStmt = this.db.prepare(`
          INSERT OR IGNORE INTO users (id, name, email, role, status, department, cases_count, last_active, avatar_url, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
        `);
        for (const u of ref.users) {
          uStmt.run(u.id, u.name, u.email, u.role, u.status || 'Active', u.department || 'Oral & Maxillofacial Surgery', u.casesCount || 0, u.lastActive || 'Recently', u.avatarUrl || null, nowIso, nowIso);
        }
      }

      if (Array.isArray(ref.knowledgeDocs)) {
        const kStmt = this.db.prepare(`
          INSERT OR IGNORE INTO knowledge_documents (id, title, category, version, last_updated, pages, author, summary, download_url, content_markdown, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
        `);
        for (const d of ref.knowledgeDocs) {
          kStmt.run(d.id, d.title, d.category, d.version, d.lastUpdated, d.pages || 1, d.author, d.summary, d.downloadUrl || null, d.contentMarkdown || null, nowIso);
        }
      }

      if (Array.isArray(ref.rubricCriteria)) {
        const rStmt = this.db.prepare(`
          INSERT OR IGNORE INTO rubric_criteria (id, code, title, domain, weight, target_range, tolerance_mm, description, updated_in_version, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
        `);
        for (const rc of ref.rubricCriteria) {
          rStmt.run(rc.id, rc.code, rc.title, rc.domain, rc.weight, rc.targetRange, rc.toleranceMm, rc.description, rc.updatedInVersion, nowIso);
        }
      }

      if (Array.isArray(ref.rubricVersions)) {
        const rvStmt = this.db.prepare(`
          INSERT OR IGNORE INTO rubric_versions (version, release_date, status, changelog_json, reviewed_by, created_at)
          VALUES (?, ?, ?, ?, ?, ?);
        `);
        for (const rv of ref.rubricVersions) {
          rvStmt.run(rv.version, rv.releaseDate, rv.status, JSON.stringify(rv.changelog || []), rv.reviewedBy, nowIso);
        }
      }

      if (Array.isArray(ref.conversations)) {
        const cStmt = this.db.prepare(`
          INSERT OR IGNORE INTO copilot_conversations (id, title, case_id, case_name, owner_id, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?);
        `);
        const mStmt = this.db.prepare(`
          INSERT OR IGNORE INTO copilot_messages (
            id, conversation_id, role, content, timestamp, user_name, user_role,
            case_context_id, thinking_trace_json, clinical_dossier_json, sources_json,
            nested_card_json, suggestions_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
        `);

        for (const conv of ref.conversations) {
          cStmt.run(conv.id, conv.title, conv.caseId || null, conv.caseName || null, 'usr-1', conv.createdAt || nowIso, conv.updatedAt || nowIso);
          if (Array.isArray(conv.messages)) {
            for (const msg of conv.messages) {
              mStmt.run(
                msg.id,
                conv.id,
                msg.role,
                msg.content,
                msg.timestamp || '00:00',
                msg.userName || null,
                msg.userRole || null,
                msg.caseContextId || null,
                msg.thinkingTrace ? JSON.stringify(msg.thinkingTrace) : null,
                msg.clinicalDossier ? JSON.stringify(msg.clinicalDossier) : null,
                msg.sources ? JSON.stringify(msg.sources) : null,
                msg.nestedCard ? JSON.stringify(msg.nestedCard) : null,
                msg.suggestions ? JSON.stringify(msg.suggestions) : null,
                nowIso
              );
            }
          }
        }
      }
    } catch {
      // Continue if seed-reference cannot be parsed
    }
  }

  /**
   * Seeds research documents and chunks from backend/data/seed-research-corpus.json
   */
  public seedResearchCorpus(): void {
    const seedPath = path.resolve('backend/data/seed-research-corpus.json');
    if (!fs.existsSync(seedPath)) return;

    try {
      const raw = fs.readFileSync(seedPath, 'utf8');
      const docs = JSON.parse(raw);
      const nowIso = new Date().toISOString();

      const dStmt = this.db.prepare(`
        INSERT OR IGNORE INTO research_documents (
          id, title, authors_json, publication_details_json, document_type,
          access_level, verification_status, approved_for_ai, file_path,
          abstract_text, governance_notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
      `);

      const cStmt = this.db.prepare(`
        INSERT OR IGNORE INTO research_document_chunks (
          id, document_id, section_title, page_start, page_end,
          content, keywords_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?);
      `);

      for (const d of docs) {
        dStmt.run(
          d.id,
          d.title,
          JSON.stringify(d.authors || []),
          JSON.stringify(d.publicationDetails || {}),
          d.documentType,
          d.accessLevel,
          d.verificationStatus,
          d.approvedForAi ? 1 : 0,
          d.filePath || null,
          d.abstractText || null,
          d.governanceNotes || null,
          nowIso,
          nowIso
        );

        if (Array.isArray(d.chunks)) {
          for (const c of d.chunks) {
            cStmt.run(
              c.id,
              d.id,
              c.sectionTitle,
              c.pageStart || null,
              c.pageEnd || null,
              c.content,
              JSON.stringify(c.keywords || []),
              nowIso
            );
          }
        }
      }
    } catch {
      // Continue if research corpus cannot be parsed
    }
  }

  /**
   * Lists cases according to filter parameters
   */
  public list(filter?: CaseFilter): CaseItem[] {
    let sql = 'SELECT * FROM cases WHERE is_deleted = 0';
    const params: unknown[] = [];

    if (!filter?.includeArchived) {
      sql += ' AND is_archived = 0';
    }

    if (filter?.status && filter.status !== 'all') {
      sql += ' AND status = ?';
      params.push(filter.status);
    }

    if (filter?.procedure && filter.procedure !== 'all') {
      sql += ' AND procedure = ?';
      params.push(filter.procedure);
    }

    if (filter?.tab === 'mine' && filter.currentUserId) {
      sql += ' AND owner_id = ?';
      params.push(filter.currentUserId);
    } else if (filter?.tab === 'shared') {
      sql += ' AND is_shared = 1';
    }

    if (filter?.search) {
      const q = `%${filter.search.toLowerCase()}%`;
      sql += ' AND (LOWER(case_number) LIKE ? OR LOWER(patient_name) LIKE ? OR LOWER(patient_id) LIKE ? OR LOWER(procedure) LIKE ?)';
      params.push(q, q, q, q);
    }

    sql += ' ORDER BY created_at DESC;';

    const rows = this.db.prepare(sql).all(...params) as Record<string, unknown>[];
    return rows.map((r) => this.hydrateCaseItem(r, false));
  }

  /**
   * Retrieves a single case by ID with full measurements and files
   */
  public getById(id: string): CaseItem | null {
    const row = this.db.prepare('SELECT * FROM cases WHERE id = ? AND is_deleted = 0;').get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return this.hydrateCaseItem(row, true);
  }

  /**
   * Retrieves a single case by caseNumber
   */
  public getByCaseNumber(caseNumber: string): CaseItem | null {
    const row = this.db.prepare('SELECT * FROM cases WHERE case_number = ? AND is_deleted = 0;').get(caseNumber) as Record<string, unknown> | undefined;
    if (!row) return null;
    return this.hydrateCaseItem(row, true);
  }

  /**
   * Inserts a new case item
   */
  public insert(c: Partial<CaseItem>, actorId: string): CaseItem {
    const id = c.id || `case-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const caseNumber = c.caseNumber || `MX-2026-${Date.now().toString().slice(-4)}${Math.floor(1000 + Math.random() * 9000)}`;
    const patientName = c.patientName || 'Anonymous Patient';
    const patientId = c.patientId || `MRN-${Math.floor(100000 + Math.random() * 899999)}`;
    const age = c.age ?? 30;
    const gender = c.gender || 'Female';
    const procedure = c.procedure || 'Bimaxillary Osteotomy';
    const stage = c.stage || 'Pre-Operative Planning';
    const status = c.status || 'draft';
    const lastUpdated = c.lastUpdated || 'Just now';
    const surgeryDate = c.surgeryDate || new Date().toISOString().split('T')[0];
    const primarySurgeon = c.primarySurgeon || 'Primary Evaluator';
    const evaluator = 'SADIE Evaluator v3.2';
    const ownerId = c.ownerId || actorId;
    const isShared = c.isShared ? 1 : 0;
    const needsAttention = c.needsAttention ? 1 : 0;
    const attentionReason = c.attentionReason || null;
    const notes = c.notes || '';
    const nowIso = new Date().toISOString();

    const metadataObj = {
      evidence: c.evidence || [],
    };

    const stmt = this.db.prepare(`
      INSERT INTO cases (
        id, case_number, patient_name, patient_id, age, gender,
        procedure, stage, status, last_updated, surgery_date,
        primary_surgeon, evaluator, owner_id, is_shared,
        needs_attention, attention_reason, notes, metadata,
        is_archived, is_deleted, created_at, updated_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        0, 0, ?, ?
      );
    `);

    stmt.run(
      id, caseNumber, patientName, patientId, age, gender,
      procedure, stage, status, lastUpdated, surgeryDate,
      primarySurgeon, evaluator, ownerId, isShared,
      needsAttention, attentionReason, notes, JSON.stringify(metadataObj),
      nowIso, nowIso
    );

    // Insert measurements if provided
    if (c.measurements && c.measurements.length > 0) {
      const mStmt = this.db.prepare(`
        INSERT INTO case_measurements (
          id, case_id, name, landmark, pre_op, post_op, change,
          unit, expected_range_min, expected_range_max, status, category, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
      `);
      for (const m of c.measurements) {
        mStmt.run(
          m.id || `m-${Date.now()}-${Math.random()}`,
          id,
          m.name,
          m.landmark,
          m.preOp,
          m.postOp,
          m.change,
          m.unit,
          m.expectedRange ? m.expectedRange[0] : null,
          m.expectedRange ? m.expectedRange[1] : null,
          m.status,
          m.category,
          m.notes || null
        );
      }
    }

    // Insert files if provided
    if (c.files && c.files.length > 0) {
      const fStmt = this.db.prepare(`
        INSERT INTO case_files (
          id, case_id, name, type, size, upload_date, url, view_type, is_key_imaging
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);
      `);
      for (const f of c.files) {
        fStmt.run(
          f.id || `f-${Date.now()}-${Math.random()}`,
          id,
          f.name,
          f.type,
          f.size,
          f.uploadDate || nowIso,
          f.url,
          f.viewType,
          f.isKeyImaging ? 1 : 0
        );
      }
    }

    this.logAudit(id, actorId, 'CREATE_CASE', `Case ${caseNumber} created.`);

    return this.getById(id)!;
  }

  /**
   * Updates an existing case item
   */
  public update(id: string, patch: Partial<CaseItem>, actorId: string): CaseItem {
    const existing = this.getById(id);
    if (!existing) {
      throw new Error(`Case with id "${id}" not found.`);
    }

    const updates: string[] = [];
    const params: unknown[] = [];

    if (patch.caseNumber !== undefined) {
      updates.push('case_number = ?');
      params.push(patch.caseNumber);
    }
    if (patch.patientName !== undefined) {
      updates.push('patient_name = ?');
      params.push(patch.patientName);
    }
    if (patch.patientId !== undefined) {
      updates.push('patient_id = ?');
      params.push(patch.patientId);
    }
    if (patch.age !== undefined) {
      updates.push('age = ?');
      params.push(patch.age);
    }
    if (patch.gender !== undefined) {
      updates.push('gender = ?');
      params.push(patch.gender);
    }
    if (patch.procedure !== undefined) {
      updates.push('procedure = ?');
      params.push(patch.procedure);
    }
    if (patch.stage !== undefined) {
      updates.push('stage = ?');
      params.push(patch.stage);
    }
    if (patch.status !== undefined) {
      updates.push('status = ?');
      params.push(patch.status);
    }
    if (patch.surgeryDate !== undefined) {
      updates.push('surgery_date = ?');
      params.push(patch.surgeryDate);
    }
    if (patch.primarySurgeon !== undefined) {
      updates.push('primary_surgeon = ?');
      params.push(patch.primarySurgeon);
    }
    if (patch.isShared !== undefined) {
      updates.push('is_shared = ?');
      params.push(patch.isShared ? 1 : 0);
    }
    if (patch.needsAttention !== undefined) {
      updates.push('needs_attention = ?');
      params.push(patch.needsAttention ? 1 : 0);
    }
    if (patch.attentionReason !== undefined) {
      updates.push('attention_reason = ?');
      params.push(patch.attentionReason);
    }
    if (patch.notes !== undefined) {
      updates.push('notes = ?');
      params.push(patch.notes);
    }

    updates.push('last_updated = ?');
    params.push('Just now');

    updates.push('updated_at = ?');
    params.push(new Date().toISOString());

    params.push(id);

    const sql = `UPDATE cases SET ${updates.join(', ')} WHERE id = ? AND is_deleted = 0;`;
    this.db.prepare(sql).run(...params);

    this.logAudit(id, actorId, 'UPDATE_CASE', `Fields updated: ${Object.keys(patch).join(', ')}`);

    return this.getById(id)!;
  }

  /**
   * Marks a case as deleted (soft delete)
   */
  public delete(id: string, actorId: string): boolean {
    const existing = this.getById(id);
    if (!existing) return false;

    this.db.prepare('UPDATE cases SET is_deleted = 1, updated_at = ? WHERE id = ?;').run(
      new Date().toISOString(),
      id
    );

    this.logAudit(id, actorId, 'DELETE_CASE', `Case ${existing.caseNumber} deleted.`);
    return true;
  }

  /**
   * Archives a case
   */
  public archive(id: string, actorId: string): CaseItem {
    const existing = this.getById(id);
    if (!existing) {
      throw new Error(`Case with id "${id}" not found.`);
    }

    this.db.prepare("UPDATE cases SET is_archived = 1, status = 'archived', updated_at = ? WHERE id = ?;").run(
      new Date().toISOString(),
      id
    );

    this.logAudit(id, actorId, 'ARCHIVE_CASE', `Case ${existing.caseNumber} archived.`);
    return this.getById(id)!;
  }

  /**
   * Appends an immutable audit log record
   */
  private logAudit(caseId: string, userId: string, action: string, details: string): void {
    const logId = `log-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    this.db.prepare(`
      INSERT INTO case_audit_logs (id, case_id, user_id, action, details, created_at)
      VALUES (?, ?, ?, ?, ?, ?);
    `).run(logId, caseId, userId, action, details, new Date().toISOString());
  }

  /**
   * Converts a raw SQLite database row into a typed CaseItem
   */
  private hydrateCaseItem(r: Record<string, unknown>, includeDetails: boolean): CaseItem {
    const caseId = r.id as string;
    let measurements: MeasurementItem[] = [];
    let files: CaseFile[] = [];
    let evidence: FindingEvidence[] = [];

    if (r.metadata) {
      try {
        const meta = JSON.parse(r.metadata as string);
        if (meta.evidence) evidence = meta.evidence;
      } catch {
        // Fallback to empty evidence
      }
    }

    if (includeDetails) {
      const mRows = this.db.prepare('SELECT * FROM case_measurements WHERE case_id = ?;').all(caseId) as Record<string, unknown>[];
      measurements = mRows.map((m) => ({
        id: m.id as string,
        name: (m.name as string) || '',
        landmark: (m.landmark as string) || '',
        preOp: Number(m.pre_op),
        postOp: Number(m.post_op),
        change: Number(m.change),
        unit: (m.unit as MeasurementItem['unit']) || 'mm',
        expectedRange: [Number(m.expected_range_min), Number(m.expected_range_max)],
        status: (m.status as MeasurementItem['status']) || 'within-norm',
        category: (m.category as MeasurementItem['category']) || 'Skeletal',
        notes: (m.notes as string) || undefined,
      }));

      const fRows = this.db.prepare('SELECT * FROM case_files WHERE case_id = ?;').all(caseId) as Record<string, unknown>[];
      files = fRows.map((f) => ({
        id: f.id as string,
        name: f.name as string,
        type: f.type as CaseFile['type'],
        size: f.size as string,
        sizeBytes: typeof f.size_bytes === 'number' ? f.size_bytes : (f.size_bytes ? Number(f.size_bytes) : undefined),
        sha256Hash: (f.sha256_hash as string) || undefined,
        checksumVerificationStatus: (f.checksum_verification_status as any) || undefined,
        uploaderId: (f.uploader_id as string) || undefined,
        storageProvider: (f.storage_provider as any) || undefined,
        status: (f.status as string) || undefined,
        uploadDate: f.upload_date as string,
        url: f.url as string,
        viewType: f.view_type as CaseFile['viewType'],
        isKeyImaging: Boolean(f.is_key_imaging),
      }));
    }

    return {
      id: caseId,
      caseNumber: r.case_number as string,
      patientName: r.patient_name as string,
      patientId: r.patient_id as string,
      age: Number(r.age),
      gender: r.gender as CaseItem['gender'],
      procedure: r.procedure as CaseItem['procedure'],
      stage: r.stage as CaseItem['stage'],
      status: r.status as CaseItem['status'],
      lastUpdated: r.last_updated as string,
      surgeryDate: r.surgery_date as string,
      primarySurgeon: r.primary_surgeon as string,
      evaluator: r.evaluator as string,
      ownerId: r.owner_id as string,
      isShared: Boolean(r.is_shared),
      needsAttention: Boolean(r.needs_attention),
      attentionReason: (r.attention_reason as string) || undefined,
      notes: (r.notes as string) || '',
      domainScores: [], // Strictly no clinical scores stored
      measurements,
      evidence,
      files,
    };
  }

  public insertFileRecord(file: StoredFileRecord): void {
    const stmt = this.db.prepare(`
      INSERT INTO case_files (
        id, case_id, name, type, size, size_bytes, mime_type,
        storage_path, storage_provider, bucket_name, sha256_hash,
        checksum_verification_status, status, uploader_id, upload_date,
        url, view_type, is_key_imaging, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
    `);
    stmt.run(
      file.id,
      file.caseId,
      file.name,
      file.type,
      file.size,
      file.sizeBytes || 0,
      file.mimeType,
      file.storagePath,
      file.storageProvider || 'local',
      file.bucketName || 'case-files',
      file.sha256Hash || '',
      file.checksumVerificationStatus || 'unverified',
      file.status || 'available',
      file.uploaderId,
      file.uploadDate,
      file.url,
      file.viewType,
      file.isKeyImaging ? 1 : 0,
      file.createdAt
    );
    this.logAudit(file.caseId, file.uploaderId, 'UPLOAD_FILE', `Uploaded file ${file.name} (${file.size})`);
  }

  public getFileRecord(caseId: string, fileId: string): StoredFileRecord | null {
    const row = this.db.prepare('SELECT * FROM case_files WHERE case_id = ? AND id = ?;').get(caseId, fileId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: row.id as string,
      caseId: row.case_id as string,
      name: row.name as string,
      type: row.type as string,
      size: row.size as string,
      sizeBytes: Number(row.size_bytes || 0),
      mimeType: (row.mime_type as string) || 'application/octet-stream',
      storagePath: (row.storage_path as string) || '',
      storageProvider: (row.storage_provider as StorageProvider) || 'local',
      bucketName: (row.bucket_name as string) || 'case-files',
      sha256Hash: (row.sha256_hash as string) || '',
      checksumVerificationStatus: (row.checksum_verification_status as ChecksumVerificationStatus) || 'unverified',
      status: (row.status as FileAvailabilityStatus) || 'available',
      uploaderId: (row.uploader_id as string) || 'unknown',
      uploadDate: (row.upload_date as string) || '',
      url: (row.url as string) || '',
      viewType: (row.view_type as string) || 'xray',
      isKeyImaging: Boolean(row.is_key_imaging),
      createdAt: (row.created_at as string) || '',
    };
  }

  public listFilesForCase(caseId: string): StoredFileRecord[] {
    const rows = this.db.prepare('SELECT * FROM case_files WHERE case_id = ? ORDER BY created_at DESC;').all(caseId) as Record<string, unknown>[];
    return rows.map((row) => ({
      id: row.id as string,
      caseId: row.case_id as string,
      name: row.name as string,
      type: row.type as string,
      size: row.size as string,
      sizeBytes: Number(row.size_bytes || 0),
      mimeType: (row.mime_type as string) || 'application/octet-stream',
      storagePath: (row.storage_path as string) || '',
      storageProvider: (row.storage_provider as StorageProvider) || 'local',
      bucketName: (row.bucket_name as string) || 'case-files',
      sha256Hash: (row.sha256_hash as string) || '',
      checksumVerificationStatus: (row.checksum_verification_status as ChecksumVerificationStatus) || 'unverified',
      status: (row.status as FileAvailabilityStatus) || 'available',
      uploaderId: (row.uploader_id as string) || 'unknown',
      uploadDate: (row.upload_date as string) || '',
      url: (row.url as string) || '',
      viewType: (row.view_type as string) || 'xray',
      isKeyImaging: Boolean(row.is_key_imaging),
      createdAt: (row.created_at as string) || '',
    }));
  }

  public deleteFileRecord(caseId: string, fileId: string): boolean {
    const existing = this.getFileRecord(caseId, fileId);
    if (!existing) return false;
    this.db.prepare('DELETE FROM case_files WHERE case_id = ? AND id = ?;').run(caseId, fileId);
    this.logAudit(caseId, 'system', 'DELETE_FILE', `Deleted file ${existing.name}`);
    return true;
  }

  public createUploadSession(session: UploadSessionRecord): void {
    const stmt = this.db.prepare(`
      INSERT INTO file_upload_sessions (
        id, case_id, uploader_id, filename, file_type,
        declared_size_bytes, mime_type, storage_path, bucket_name,
        upload_token, signed_upload_url, upload_method, status,
        client_declared_sha256, is_key_imaging, expires_at, created_at, confirmed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
    `);
    stmt.run(
      session.id,
      session.caseId,
      session.uploaderId,
      session.filename,
      session.fileType,
      session.declaredSizeBytes,
      session.mimeType,
      session.storagePath,
      session.bucketName,
      session.uploadToken || null,
      session.signedUploadUrl || null,
      session.uploadMethod,
      session.status,
      session.clientDeclaredSha256 || null,
      session.isKeyImaging ? 1 : 0,
      session.expiresAt,
      session.createdAt,
      session.confirmedAt || null
    );
    this.logAudit(session.caseId, session.uploaderId, 'CREATE_UPLOAD_SESSION', `Upload session created for ${session.filename} (${session.declaredSizeBytes} bytes)`);
  }

  public getUploadSession(sessionId: string): UploadSessionRecord | null {
    const row = this.db.prepare('SELECT * FROM file_upload_sessions WHERE id = ?;').get(sessionId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: row.id as string,
      caseId: row.case_id as string,
      uploaderId: row.uploader_id as string,
      filename: row.filename as string,
      fileType: row.file_type as string,
      declaredSizeBytes: Number(row.declared_size_bytes || 0),
      mimeType: row.mime_type as string,
      storagePath: row.storage_path as string,
      bucketName: (row.bucket_name as string) || 'case-files',
      uploadToken: (row.upload_token as string) || undefined,
      signedUploadUrl: (row.signed_upload_url as string) || undefined,
      uploadMethod: (row.upload_method as 'signed-put' | 'resumable-tus') || 'signed-put',
      status: (row.status as 'pending' | 'confirmed' | 'expired' | 'aborted') || 'pending',
      clientDeclaredSha256: (row.client_declared_sha256 as string) || undefined,
      isKeyImaging: Boolean(row.is_key_imaging),
      expiresAt: row.expires_at as string,
      createdAt: row.created_at as string,
      confirmedAt: (row.confirmed_at as string) || undefined,
    };
  }

  public confirmUploadSession(
    sessionId: string,
    fileRecord: StoredFileRecord,
    actorId: string
  ): StoredFileRecord {
    const session = this.getUploadSession(sessionId);
    if (!session) {
      throw new NotFoundError(`Upload session "${sessionId}" not found.`);
    }
    if (session.status === 'confirmed') {
      throw new ConflictError(`Upload session "${sessionId}" has already been confirmed.`);
    }
    const now = new Date();
    if (session.status === 'expired' || now > new Date(session.expiresAt)) {
      this.db.prepare("UPDATE file_upload_sessions SET status = 'expired' WHERE id = ?;").run(sessionId);
      throw new AppError(`Upload session "${sessionId}" has expired.`, 410, 'UPLOAD_SESSION_EXPIRED');
    }
    if (session.status === 'aborted') {
      throw new AppError(`Upload session "${sessionId}" is aborted.`, 400, 'UPLOAD_SESSION_ABORTED');
    }

    const nowIso = now.toISOString();
    this.db.prepare("UPDATE file_upload_sessions SET status = 'confirmed', confirmed_at = ? WHERE id = ?;").run(nowIso, sessionId);
    this.insertFileRecord(fileRecord);
    this.db.prepare("UPDATE cases SET last_updated = ?, updated_at = ? WHERE id = ?;").run(nowIso, nowIso, fileRecord.caseId);
    this.logAudit(fileRecord.caseId, actorId, 'CONFIRM_UPLOAD', `Confirmed upload for ${fileRecord.name} (SHA-256: ${(fileRecord.sha256Hash || '').substring(0, 8)}...)`);
    return fileRecord;
  }

  public listUploadSessions(caseId?: string): UploadSessionRecord[] {
    let rows: Record<string, unknown>[];
    if (caseId) {
      rows = this.db.prepare('SELECT * FROM file_upload_sessions WHERE case_id = ? ORDER BY created_at DESC;').all(caseId) as Record<string, unknown>[];
    } else {
      rows = this.db.prepare('SELECT * FROM file_upload_sessions ORDER BY created_at DESC;').all() as Record<string, unknown>[];
    }
    return rows.map((row) => ({
      id: row.id as string,
      caseId: row.case_id as string,
      uploaderId: row.uploader_id as string,
      filename: row.filename as string,
      fileType: row.file_type as string,
      declaredSizeBytes: Number(row.declared_size_bytes || 0),
      mimeType: row.mime_type as string,
      storagePath: row.storage_path as string,
      bucketName: (row.bucket_name as string) || 'case-files',
      uploadToken: (row.upload_token as string) || undefined,
      signedUploadUrl: (row.signed_upload_url as string) || undefined,
      uploadMethod: (row.upload_method as 'signed-put' | 'resumable-tus') || 'signed-put',
      status: (row.status as 'pending' | 'confirmed' | 'expired' | 'aborted') || 'pending',
      clientDeclaredSha256: (row.client_declared_sha256 as string) || undefined,
      isKeyImaging: Boolean(row.is_key_imaging),
      expiresAt: row.expires_at as string,
      createdAt: row.created_at as string,
      confirmedAt: (row.confirmed_at as string) || undefined,
    }));
  }

  public cleanupExpiredUploadSessions(olderThanMs = 24 * 60 * 60 * 1000): number {
    const cutoff = new Date(Date.now() - olderThanMs).toISOString();
    const result = this.db.prepare("UPDATE file_upload_sessions SET status = 'expired' WHERE status = 'pending' AND (expires_at < datetime('now') OR created_at < ?);").run(cutoff);
    return Number(result.changes || 0);
  }

  public insertExamination(record: ClinicalExaminationRecord): void {
    const stmt = this.db.prepare(`
      INSERT INTO raw_clinical_examinations (
        id, case_id, examiner_id, examiner_name, examiner_role,
        exam_date, clinical_stage, domain, notes, epistemic_state,
        state_reason, findings_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
    `);
    stmt.run(
      record.id,
      record.caseId,
      record.examinerId,
      record.examinerName || null,
      record.examinerRole || null,
      record.examDate,
      record.clinicalStage,
      record.domain,
      record.notes || null,
      record.epistemicState,
      record.stateReason || null,
      JSON.stringify(record.findings || []),
      record.createdAt
    );
    this.logAudit(
      record.caseId,
      record.examinerId,
      'RECORD_CLINICAL_EXAM',
      `Recorded ${record.domain} exam (${record.epistemicState})`
    );
  }

  public listExaminationsForCase(caseId: string): ClinicalExaminationRecord[] {
    const rows = this.db.prepare('SELECT * FROM raw_clinical_examinations WHERE case_id = ? ORDER BY exam_date DESC;').all(caseId) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: r.id as string,
      caseId: r.case_id as string,
      examinerId: r.examiner_id as string,
      examinerName: (r.examiner_name as string) || undefined,
      examinerRole: (r.examiner_role as string) || undefined,
      examDate: r.exam_date as string,
      clinicalStage: r.clinical_stage as string,
      domain: r.domain as string,
      notes: (r.notes as string) || undefined,
      epistemicState: r.epistemic_state as ClinicalExaminationRecord['epistemicState'],
      stateReason: (r.state_reason as string) || undefined,
      findings: JSON.parse((r.findings_json as string) || '[]'),
      createdAt: r.created_at as string,
    }));
  }

  public insertQuestionnaire(record: PatientQuestionnaireRecord): void {
    const stmt = this.db.prepare(`
      INSERT INTO raw_patient_questionnaires (
        id, case_id, instrument_name, instrument_version,
        respondent_type, completion_date, responses_json,
        epistemic_state, recorded_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
    `);
    stmt.run(
      record.id,
      record.caseId,
      record.instrumentName,
      record.instrumentVersion,
      record.respondentType,
      record.completionDate,
      JSON.stringify(record.responses || []),
      record.epistemicState,
      record.recordedBy,
      record.createdAt
    );
    this.logAudit(
      record.caseId,
      record.recordedBy,
      'RECORD_PATIENT_QUESTIONNAIRE',
      `Recorded ${record.instrumentName} (${record.epistemicState})`
    );
  }

  public listQuestionnairesForCase(caseId: string): PatientQuestionnaireRecord[] {
    const rows = this.db.prepare('SELECT * FROM raw_patient_questionnaires WHERE case_id = ? ORDER BY completion_date DESC;').all(caseId) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: r.id as string,
      caseId: r.case_id as string,
      instrumentName: r.instrument_name as string,
      instrumentVersion: r.instrument_version as string,
      respondentType: r.respondent_type as PatientQuestionnaireRecord['respondentType'],
      completionDate: r.completion_date as string,
      responses: JSON.parse((r.responses_json as string) || '[]'),
      epistemicState: r.epistemic_state as PatientQuestionnaireRecord['epistemicState'],
      recordedBy: r.recorded_by as string,
      createdAt: r.created_at as string,
    }));
  }

  public insertRadiologicalObservation(record: RadiologicalObservationRecord): void {
    const stmt = this.db.prepare(`
      INSERT INTO raw_radiological_observations (
        id, case_id, anatomical_region, observation_text,
        observation_source, observation_method, imaging_file_id,
        measurement_value, measurement_unit, reference_range_min,
        reference_range_max, epistemic_state, epistemic_notes,
        recorded_by, reviewer_id, reviewer_role, review_timestamp,
        verification_status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
    `);
    stmt.run(
      record.id,
      record.caseId,
      record.anatomicalRegion,
      record.observationText,
      record.observationSource,
      record.observationMethod,
      record.imagingFileId || null,
      record.measurementValue !== undefined ? record.measurementValue : null,
      record.measurementUnit || null,
      record.referenceRange ? record.referenceRange[0] : null,
      record.referenceRange ? record.referenceRange[1] : null,
      record.epistemicState,
      record.epistemicNotes || null,
      record.recordedBy,
      record.reviewerId || null,
      record.reviewerRole || null,
      record.reviewTimestamp || null,
      record.verificationStatus,
      record.createdAt,
      record.updatedAt
    );
    this.logAudit(
      record.caseId,
      record.recordedBy,
      'RECORD_RADIOLOGY_OBSERVATION',
      `Recorded observation on ${record.anatomicalRegion} via ${record.observationSource} (${record.epistemicState})`
    );
  }

  public getRadiologicalObservation(caseId: string, id: string): RadiologicalObservationRecord | null {
    const r = this.db.prepare('SELECT * FROM raw_radiological_observations WHERE case_id = ? AND id = ?;').get(caseId, id) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      id: r.id as string,
      caseId: r.case_id as string,
      anatomicalRegion: r.anatomical_region as string,
      observationText: r.observation_text as string,
      observationSource: r.observation_source as RadiologicalObservationRecord['observationSource'],
      observationMethod: r.observation_method as RadiologicalObservationRecord['observationMethod'],
      imagingFileId: (r.imaging_file_id as string) || undefined,
      measurementValue: r.measurement_value !== null ? Number(r.measurement_value) : undefined,
      measurementUnit: (r.measurement_unit as string) || undefined,
      referenceRange: r.reference_range_min !== null && r.reference_range_max !== null
        ? [Number(r.reference_range_min), Number(r.reference_range_max)]
        : undefined,
      epistemicState: r.epistemic_state as RadiologicalObservationRecord['epistemicState'],
      epistemicNotes: (r.epistemic_notes as string) || undefined,
      recordedBy: r.recorded_by as string,
      reviewerId: (r.reviewer_id as string) || undefined,
      reviewerRole: (r.reviewer_role as string) || undefined,
      reviewTimestamp: (r.review_timestamp as string) || undefined,
      verificationStatus: r.verification_status as RadiologicalObservationRecord['verificationStatus'],
      createdAt: r.created_at as string,
      updatedAt: r.updated_at as string,
    };
  }

  public listRadiologicalObservationsForCase(caseId: string): RadiologicalObservationRecord[] {
    const rows = this.db.prepare('SELECT * FROM raw_radiological_observations WHERE case_id = ? ORDER BY created_at DESC;').all(caseId) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: r.id as string,
      caseId: r.case_id as string,
      anatomicalRegion: r.anatomical_region as string,
      observationText: r.observation_text as string,
      observationSource: r.observation_source as RadiologicalObservationRecord['observationSource'],
      observationMethod: r.observation_method as RadiologicalObservationRecord['observationMethod'],
      imagingFileId: (r.imaging_file_id as string) || undefined,
      measurementValue: r.measurement_value !== null ? Number(r.measurement_value) : undefined,
      measurementUnit: (r.measurement_unit as string) || undefined,
      referenceRange: r.reference_range_min !== null && r.reference_range_max !== null
        ? [Number(r.reference_range_min), Number(r.reference_range_max)]
        : undefined,
      epistemicState: r.epistemic_state as RadiologicalObservationRecord['epistemicState'],
      epistemicNotes: (r.epistemic_notes as string) || undefined,
      recordedBy: r.recorded_by as string,
      reviewerId: (r.reviewer_id as string) || undefined,
      reviewerRole: (r.reviewer_role as string) || undefined,
      reviewTimestamp: (r.review_timestamp as string) || undefined,
      verificationStatus: r.verification_status as RadiologicalObservationRecord['verificationStatus'],
      createdAt: r.created_at as string,
      updatedAt: r.updated_at as string,
    }));
  }

  public updateRadiologicalVerification(
    caseId: string,
    id: string,
    reviewerId: string,
    reviewerRole: string,
    status: VerificationStatus,
    amendedText?: string
  ): RadiologicalObservationRecord {
    const existing = this.getRadiologicalObservation(caseId, id);
    if (!existing) {
      throw new Error(`Radiological observation "${id}" not found.`);
    }

    const nowIso = new Date().toISOString();
    let sql = `
      UPDATE raw_radiological_observations
      SET verification_status = ?,
          reviewer_id = ?,
          reviewer_role = ?,
          review_timestamp = ?,
          updated_at = ?
    `;
    const params: unknown[] = [status, reviewerId, reviewerRole, nowIso, nowIso];

    if (amendedText !== undefined) {
      sql += ', observation_text = ?';
      params.push(amendedText);
    }

    sql += ' WHERE case_id = ? AND id = ?;';
    params.push(caseId, id);

    this.db.prepare(sql).run(...params);

    this.logAudit(
      caseId,
      reviewerId,
      'VERIFY_RADIOLOGY_OBSERVATION',
      `Observation ${id} on ${existing.anatomicalRegion} verified as "${status}" by ${reviewerRole}`
    );

    return this.getRadiologicalObservation(caseId, id)!;
  }

  // ==========================================
  // Users APIs
  // ==========================================

  public listUsers(): UserItem[] {
    const rows = this.db.prepare('SELECT * FROM users ORDER BY created_at ASC;').all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: r.id as string,
      name: r.name as string,
      email: r.email as string,
      role: r.role as UserItem['role'],
      status: r.status as UserItem['status'],
      department: r.department as string,
      casesCount: Number(r.cases_count || 0),
      lastActive: r.last_active as string,
      avatarUrl: (r.avatar_url as string) || undefined,
    }));
  }

  public getUserById(id: string): UserItem | null {
    const r = this.db.prepare('SELECT * FROM users WHERE id = ?;').get(id) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      id: r.id as string,
      name: r.name as string,
      email: r.email as string,
      role: r.role as UserItem['role'],
      status: r.status as UserItem['status'],
      department: r.department as string,
      casesCount: Number(r.cases_count || 0),
      lastActive: r.last_active as string,
      avatarUrl: (r.avatar_url as string) || undefined,
    };
  }

  public getUserByEmail(email: string): UserItem | null {
    const r = this.db.prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?);').get(email) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      id: r.id as string,
      name: r.name as string,
      email: r.email as string,
      role: r.role as UserItem['role'],
      status: r.status as UserItem['status'],
      department: r.department as string,
      casesCount: Number(r.cases_count || 0),
      lastActive: r.last_active as string,
      avatarUrl: (r.avatar_url as string) || undefined,
    };
  }

  public insertUser(u: Partial<UserItem>): UserItem {
    const id = u.id || `usr-${Date.now()}`;
    const name = u.name || 'New Surgeon';
    const email = u.email || `user-${Date.now()}@sadie-omfs.org`;
    const role = u.role || 'Resident';
    const status = u.status || 'Active';
    const department = u.department || 'Oral & Maxillofacial Surgery';
    const casesCount = u.casesCount || 0;
    const lastActive = u.lastActive || 'Just invited';
    const avatarUrl = u.avatarUrl || null;
    const nowIso = new Date().toISOString();

    const stmt = this.db.prepare(`
      INSERT INTO users (id, name, email, role, status, department, cases_count, last_active, avatar_url, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
    `);
    stmt.run(id, name, email, role, status, department, casesCount, lastActive, avatarUrl, nowIso, nowIso);
    return this.getUserById(id)!;
  }

  public updateUser(id: string, data: Partial<UserItem>): UserItem {
    const existing = this.getUserById(id);
    if (!existing) {
      throw new Error(`User "${id}" not found.`);
    }

    const name = data.name !== undefined ? data.name : existing.name;
    const email = data.email !== undefined ? data.email : existing.email;
    const role = data.role !== undefined ? data.role : existing.role;
    const status = data.status !== undefined ? data.status : existing.status;
    const department = data.department !== undefined ? data.department : existing.department;
    const avatarUrl = data.avatarUrl !== undefined ? data.avatarUrl : existing.avatarUrl;
    const nowIso = new Date().toISOString();

    this.db.prepare(`
      UPDATE users
      SET name = ?, email = ?, role = ?, status = ?, department = ?, avatar_url = ?, updated_at = ?
      WHERE id = ?;
    `).run(name, email, role, status, department, avatarUrl || null, nowIso, id);

    return this.getUserById(id)!;
  }

  public toggleUserStatus(id: string): UserItem {
    const existing = this.getUserById(id);
    if (!existing) {
      throw new Error(`User "${id}" not found.`);
    }
    const newStatus = existing.status === 'Suspended' ? 'Active' : 'Suspended';
    const nowIso = new Date().toISOString();
    this.db.prepare('UPDATE users SET status = ?, updated_at = ? WHERE id = ?;').run(newStatus, nowIso, id);
    return this.getUserById(id)!;
  }

  // ==========================================
  // Knowledge Documents APIs
  // ==========================================

  public listKnowledgeDocs(): KnowledgeDocument[] {
    const rows = this.db.prepare('SELECT * FROM knowledge_documents ORDER BY title ASC;').all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: r.id as string,
      title: r.title as string,
      category: r.category as KnowledgeDocument['category'],
      version: r.version as string,
      lastUpdated: r.last_updated as string,
      pages: Number(r.pages),
      author: r.author as string,
      summary: r.summary as string,
      downloadUrl: (r.download_url as string) || undefined,
      contentMarkdown: (r.content_markdown as string) || undefined,
    }));
  }

  public getKnowledgeDocById(id: string): KnowledgeDocument | null {
    const r = this.db.prepare('SELECT * FROM knowledge_documents WHERE id = ?;').get(id) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      id: r.id as string,
      title: r.title as string,
      category: r.category as KnowledgeDocument['category'],
      version: r.version as string,
      lastUpdated: r.last_updated as string,
      pages: Number(r.pages),
      author: r.author as string,
      summary: r.summary as string,
      downloadUrl: (r.download_url as string) || undefined,
      contentMarkdown: (r.content_markdown as string) || undefined,
    };
  }

  // ==========================================
  // Rubric Criteria & Versions APIs
  // ==========================================

  public listRubricCriteria(): RubricCriterion[] {
    const rows = this.db.prepare('SELECT * FROM rubric_criteria ORDER BY code ASC;').all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: r.id as string,
      code: r.code as string,
      title: r.title as string,
      domain: r.domain as string,
      weight: Number(r.weight),
      targetRange: r.target_range as string,
      toleranceMm: Number(r.tolerance_mm),
      description: r.description as string,
      updatedInVersion: r.updated_in_version as string,
    }));
  }

  public listRubricVersions(): RubricVersion[] {
    const rows = this.db.prepare('SELECT * FROM rubric_versions ORDER BY release_date DESC;').all() as Record<string, unknown>[];
    return rows.map((r) => ({
      version: r.version as string,
      releaseDate: r.release_date as string,
      status: r.status as RubricVersion['status'],
      changelog: JSON.parse((r.changelog_json as string) || '[]'),
      reviewedBy: r.reviewed_by as string,
    }));
  }

  // ==========================================
  // Copilot Conversations & Messages APIs
  // ==========================================

  public listConversations(ownerId?: string): CopilotConversation[] {
    let sql = 'SELECT * FROM copilot_conversations';
    const params: unknown[] = [];
    if (ownerId) {
      sql += ' WHERE owner_id = ?';
      params.push(ownerId);
    }
    sql += ' ORDER BY updated_at DESC;';

    const convRows = this.db.prepare(sql).all(...params) as Record<string, unknown>[];
    return convRows.map((c) => {
      const messages = this.getConversationMessages(c.id as string);
      return {
        id: c.id as string,
        title: c.title as string,
        caseId: (c.case_id as string) || undefined,
        caseName: (c.case_name as string) || undefined,
        createdAt: c.created_at as string,
        updatedAt: c.updated_at as string,
        messages,
      };
    });
  }

  public getConversationById(id: string): CopilotConversation | null {
    const c = this.db.prepare('SELECT * FROM copilot_conversations WHERE id = ?;').get(id) as Record<string, unknown> | undefined;
    if (!c) return null;
    const messages = this.getConversationMessages(id);
    return {
      id: c.id as string,
      title: c.title as string,
      caseId: (c.case_id as string) || undefined,
      caseName: (c.case_name as string) || undefined,
      createdAt: c.created_at as string,
      updatedAt: c.updated_at as string,
      messages,
    };
  }

  public createConversation(title: string, caseId?: string, ownerId: string = 'usr-1'): CopilotConversation {
    const id = `conv-${Date.now()}`;
    let caseName = 'All Cases (Global)';
    if (caseId) {
      const targetCase = this.getById(caseId);
      if (targetCase) {
        caseName = `${targetCase.patientName} (${targetCase.caseNumber})`;
      }
    }
    const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    this.db.prepare(`
      INSERT INTO copilot_conversations (id, title, case_id, case_name, owner_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?);
    `).run(id, title, caseId || null, caseName, ownerId, timeStr, 'Just now');

    return {
      id,
      title,
      caseId,
      caseName,
      createdAt: timeStr,
      updatedAt: 'Just now',
      messages: [],
    };
  }

  public renameConversation(id: string, title: string): boolean {
    const existing = this.getConversationById(id);
    if (!existing) return false;
    const res = this.db.prepare('UPDATE copilot_conversations SET title = ?, updated_at = ? WHERE id = ?;').run(title, 'Just now', id);
    return res.changes > 0;
  }

  public deleteConversation(id: string): boolean {
    const existing = this.getConversationById(id);
    if (!existing) return false;
    this.db.prepare('DELETE FROM copilot_messages WHERE conversation_id = ?;').run(id);
    const res = this.db.prepare('DELETE FROM copilot_conversations WHERE id = ?;').run(id);
    return res.changes > 0;
  }

  public getConversationMessages(convoId: string): CopilotMessage[] {
    const rows = this.db.prepare('SELECT * FROM copilot_messages WHERE conversation_id = ? ORDER BY created_at ASC;').all(convoId) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: r.id as string,
      role: r.role as CopilotMessage['role'],
      content: r.content as string,
      timestamp: r.timestamp as string,
      userName: (r.user_name as string) || undefined,
      userRole: (r.user_role as string) || undefined,
      caseContextId: (r.case_context_id as string) || undefined,
      thinkingTrace: r.thinking_trace_json ? JSON.parse(r.thinking_trace_json as string) : undefined,
      clinicalDossier: r.clinical_dossier_json ? JSON.parse(r.clinical_dossier_json as string) : undefined,
      sources: r.sources_json ? JSON.parse(r.sources_json as string) : undefined,
      nestedCard: r.nested_card_json ? JSON.parse(r.nested_card_json as string) : undefined,
      suggestions: r.suggestions_json ? JSON.parse(r.suggestions_json as string) : undefined,
    }));
  }

  public addCopilotMessage(convoId: string, msg: CopilotMessage): CopilotMessage {
    const id = msg.id || `msg-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const nowIso = new Date().toISOString();
    const timestamp = msg.timestamp || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    this.db.prepare(`
      INSERT INTO copilot_messages (
        id, conversation_id, role, content, timestamp, user_name, user_role,
        case_context_id, thinking_trace_json, clinical_dossier_json, sources_json,
        nested_card_json, suggestions_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
    `).run(
      id,
      convoId,
      msg.role,
      msg.content,
      timestamp,
      msg.userName || null,
      msg.userRole || null,
      msg.caseContextId || null,
      msg.thinkingTrace ? JSON.stringify(msg.thinkingTrace) : null,
      msg.clinicalDossier ? JSON.stringify(msg.clinicalDossier) : null,
      msg.sources ? JSON.stringify(msg.sources) : null,
      msg.nestedCard ? JSON.stringify(msg.nestedCard) : null,
      msg.suggestions ? JSON.stringify(msg.suggestions) : null,
      nowIso
    );

    // Touch conversation updated_at
    this.db.prepare('UPDATE copilot_conversations SET updated_at = ? WHERE id = ?;').run('Just now', convoId);

    return {
      ...msg,
      id,
      timestamp,
    };
  }
  // ==========================================
  // Non-Clinical Research AI Corpus APIs
  // ==========================================

  public insertResearchDocument(doc: ResearchDocument): void {
    const nowIso = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT INTO research_documents (
        id, title, authors_json, publication_details_json, document_type,
        access_level, verification_status, approved_for_ai, file_path,
        abstract_text, governance_notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
    `);
    stmt.run(
      doc.id,
      doc.title,
      JSON.stringify(doc.authors || []),
      JSON.stringify(doc.publicationDetails || {}),
      doc.documentType,
      doc.accessLevel,
      doc.verificationStatus,
      doc.approvedForAi ? 1 : 0,
      doc.filePath || null,
      doc.abstractText || null,
      doc.governanceNotes || null,
      doc.createdAt || nowIso,
      doc.updatedAt || nowIso
    );
  }

  public insertResearchChunk(chunk: ResearchChunk): void {
    const nowIso = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT INTO research_document_chunks (
        id, document_id, section_title, page_start, page_end,
        content, keywords_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?);
    `);
    stmt.run(
      chunk.id,
      chunk.documentId,
      chunk.sectionTitle,
      chunk.pageStart || null,
      chunk.pageEnd || null,
      chunk.content,
      JSON.stringify(chunk.keywords || []),
      chunk.createdAt || nowIso
    );
  }

  public listResearchDocuments(filter?: {
    approvedOnly?: boolean;
    accessLevel?: AccessLevel;
    documentType?: DocumentType;
  }): ResearchDocument[] {
    let sql = 'SELECT * FROM research_documents WHERE 1=1';
    const params: unknown[] = [];

    if (filter?.approvedOnly) {
      sql += ' AND approved_for_ai = 1 AND verification_status = ?';
      params.push('approved');
    }

    if (filter?.accessLevel) {
      sql += ' AND access_level = ?';
      params.push(filter.accessLevel);
    }

    if (filter?.documentType) {
      sql += ' AND document_type = ?';
      params.push(filter.documentType);
    }

    sql += ' ORDER BY created_at ASC;';

    const rows = this.db.prepare(sql).all(...params) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: r.id as string,
      title: r.title as string,
      authors: JSON.parse((r.authors_json as string) || '[]'),
      publicationDetails: JSON.parse((r.publication_details_json as string) || '{}'),
      documentType: r.document_type as DocumentType,
      accessLevel: r.access_level as AccessLevel,
      verificationStatus: r.verification_status as ResearchDocument['verificationStatus'],
      approvedForAi: Boolean(r.approved_for_ai),
      filePath: (r.file_path as string) || undefined,
      abstractText: (r.abstract_text as string) || undefined,
      governanceNotes: (r.governance_notes as string) || undefined,
      createdAt: r.created_at as string,
      updatedAt: r.updated_at as string,
    }));
  }

  public getResearchDocumentById(id: string): ResearchDocument | null {
    const r = this.db.prepare('SELECT * FROM research_documents WHERE id = ?;').get(id) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      id: r.id as string,
      title: r.title as string,
      authors: JSON.parse((r.authors_json as string) || '[]'),
      publicationDetails: JSON.parse((r.publication_details_json as string) || '{}'),
      documentType: r.document_type as DocumentType,
      accessLevel: r.access_level as AccessLevel,
      verificationStatus: r.verification_status as ResearchDocument['verificationStatus'],
      approvedForAi: Boolean(r.approved_for_ai),
      filePath: (r.file_path as string) || undefined,
      abstractText: (r.abstract_text as string) || undefined,
      governanceNotes: (r.governance_notes as string) || undefined,
      createdAt: r.created_at as string,
      updatedAt: r.updated_at as string,
    };
  }

  public getResearchDocumentChunks(documentId: string): ResearchChunk[] {
    const rows = this.db.prepare('SELECT * FROM research_document_chunks WHERE document_id = ? ORDER BY page_start ASC;').all(documentId) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: r.id as string,
      documentId: r.document_id as string,
      sectionTitle: r.section_title as string,
      pageStart: (r.page_start as string) || undefined,
      pageEnd: (r.page_end as string) || undefined,
      content: r.content as string,
      keywords: JSON.parse((r.keywords_json as string) || '[]'),
      createdAt: r.created_at as string,
    }));
  }

  public searchResearchChunks(
    queryTerms: string[],
    options?: { approvedOnly?: boolean; accessLevel?: AccessLevel; limit?: number }
  ): (ResearchChunk & { document: ResearchDocument; score: number })[] {
    const approvedOnly = options?.approvedOnly ?? true;
    const limit = options?.limit ?? 10;

    const RESEARCH_STOPWORDS = new Set([
      'a', 'an', 'the', 'and', 'or', 'but', 'if', 'then', 'else', 'when',
      'at', 'by', 'for', 'with', 'about', 'against', 'between', 'into',
      'through', 'during', 'before', 'after', 'above', 'below', 'to', 'from',
      'up', 'down', 'in', 'out', 'on', 'off', 'over', 'under', 'again',
      'further', 'once', 'here', 'there', 'all', 'any', 'both',
      'each', 'few', 'more', 'most', 'other', 'some', 'such', 'no', 'nor',
      'not', 'only', 'own', 'same', 'so', 'than', 'too', 'very', 'can',
      'will', 'just', 'should', 'now', 'is', 'am', 'are', 'was', 'were',
      'be', 'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did',
      'what', 'which', 'who', 'whom', 'this', 'that', 'these', 'those',
      'how', 'why', 'where', 'regarding', 'first', 'first-line', 'standard'
    ]);

    // Filter query terms to meaningful words (length >= 3 and not in stopwords)
    const filteredTerms = queryTerms
      .map((t) => t.toLowerCase().trim())
      .filter((t) => t.length >= 3 && !RESEARCH_STOPWORDS.has(t));

    if (filteredTerms.length === 0) {
      return [];
    }

    let sql = `
      SELECT c.*, d.title as doc_title, d.authors_json as doc_authors_json,
             d.publication_details_json as doc_pub_json, d.document_type as doc_type,
             d.access_level as doc_access, d.verification_status as doc_verif,
             d.approved_for_ai as doc_ai_approved, d.file_path as doc_file,
             d.abstract_text as doc_abstract, d.governance_notes as doc_gov
      FROM research_document_chunks c
      JOIN research_documents d ON c.document_id = d.id
      WHERE 1=1
    `;
    const params: unknown[] = [];

    if (approvedOnly) {
      sql += ' AND d.approved_for_ai = 1 AND d.verification_status = ?';
      params.push('approved');
    }

    if (options?.accessLevel) {
      sql += ' AND d.access_level = ?';
      params.push(options.accessLevel);
    }

    const rows = this.db.prepare(sql).all(...params) as Record<string, unknown>[];

    const scored = rows.map((r) => {
      const content = ((r.content as string) || '').toLowerCase();
      const section = ((r.section_title as string) || '').toLowerCase();
      const keywords = JSON.parse((r.keywords_json as string) || '[]').map((k: string) => k.toLowerCase());
      const title = ((r.doc_title as string) || '').toLowerCase();

      let score = 0;
      let matchedTerms = 0;

      for (const term of filteredTerms) {
        let termMatched = false;

        // Keyword exact match
        if (keywords.includes(term)) {
          score += 10.0;
          termMatched = true;
        } else if (keywords.some((k: string) => k.includes(term) || term.includes(k))) {
          score += 5.0;
          termMatched = true;
        }

        // Section title match (whole-word regex)
        const termRegex = new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
        if (termRegex.test(section)) {
          score += 8.0;
          termMatched = true;
        }

        // Document title match
        if (termRegex.test(title)) {
          score += 4.0;
          termMatched = true;
        }

        // Content occurrences (whole-word regex)
        const contentMatches = content.match(new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'));
        if (contentMatches && contentMatches.length > 0) {
          score += Math.min(contentMatches.length, 5) * 2.0;
          termMatched = true;
        }

        if (termMatched) {
          matchedTerms++;
        }
      }

      const doc: ResearchDocument = {
        id: r.document_id as string,
        title: r.doc_title as string,
        authors: JSON.parse((r.doc_authors_json as string) || '[]'),
        publicationDetails: JSON.parse((r.doc_pub_json as string) || '{}'),
        documentType: r.doc_type as DocumentType,
        accessLevel: r.doc_access as AccessLevel,
        verificationStatus: r.doc_verif as ResearchDocument['verificationStatus'],
        approvedForAi: Boolean(r.doc_ai_approved),
        filePath: (r.doc_file as string) || undefined,
        abstractText: (r.doc_abstract as string) || undefined,
        governanceNotes: (r.doc_gov as string) || undefined,
      };

      const chunk: ResearchChunk = {
        id: r.id as string,
        documentId: r.document_id as string,
        sectionTitle: r.section_title as string,
        pageStart: (r.page_start as string) || undefined,
        pageEnd: (r.page_end as string) || undefined,
        content: r.content as string,
        keywords: JSON.parse((r.keywords_json as string) || '[]'),
        createdAt: r.created_at as string,
      };

      return {
        ...chunk,
        document: doc,
        score,
        matchedTerms,
      };
    });

    return scored
      .filter((s) => s.score >= 8.0 && s.matchedTerms >= 1) // Must have at least one strong match
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  public getResearchCorpusStats(): ResearchCorpusStats {
    const totalDocs = (this.db.prepare('SELECT COUNT(*) as cnt FROM research_documents;').get() as { cnt: number }).cnt;
    const approvedForAi = (this.db.prepare('SELECT COUNT(*) as cnt FROM research_documents WHERE approved_for_ai = 1;').get() as { cnt: number }).cnt;
    const inReview = (this.db.prepare("SELECT COUNT(*) as cnt FROM research_documents WHERE verification_status = 'in_review';").get() as { cnt: number }).cnt;
    const rejected = (this.db.prepare("SELECT COUNT(*) as cnt FROM research_documents WHERE verification_status = 'rejected';").get() as { cnt: number }).cnt;
    const fullTextCount = (this.db.prepare("SELECT COUNT(*) as cnt FROM research_documents WHERE access_level = 'full_text';").get() as { cnt: number }).cnt;
    const abstractOnlyCount = (this.db.prepare("SELECT COUNT(*) as cnt FROM research_documents WHERE access_level = 'abstract_only';").get() as { cnt: number }).cnt;
    const totalChunks = (this.db.prepare('SELECT COUNT(*) as cnt FROM research_document_chunks;').get() as { cnt: number }).cnt;

    return {
      totalDocuments: totalDocs,
      approvedForAi,
      inReview,
      rejected,
      fullTextCount,
      abstractOnlyCount,
      totalChunks,
    };
  }

  public logResearchInquiry(inquiry: {
    id: string;
    userId: string;
    query: string;
    evidenceFound: boolean;
    citations: CitationItem[];
  }): void {
    const nowIso = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT INTO research_inquiry_logs (
        id, user_id, query_text, evidence_found, citation_count,
        citations_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?);
    `);
    stmt.run(
      inquiry.id,
      inquiry.userId,
      inquiry.query,
      inquiry.evidenceFound ? 1 : 0,
      inquiry.citations.length,
      JSON.stringify(inquiry.citations),
      nowIso
    );
  }

  // =========================================================================
  // Asynchronous 3D Imaging Processing Jobs
  // =========================================================================

  private mapImagingJobRow(row: Record<string, unknown>): ImagingJobRecord {
    return {
      id: row.id as string,
      caseId: row.case_id as string,
      sourceFileId: row.source_file_id as string,
      secondaryFileId: (row.secondary_file_id as string) || undefined,
      scanEpoch: ((row.scan_epoch as string) || 'post_op') as ImagingScanEpoch,
      outputMeshFileId: (row.output_mesh_file_id as string) || undefined,
      mirroredMeshFileId: (row.mirrored_mesh_file_id as string) || undefined,
      jobType: row.job_type as ImagingJobType,
      status: row.status as ImagingJobStatus,
      parameters: row.parameters_json ? JSON.parse(row.parameters_json as string) : {},
      resultContract: row.result_contract_json ? JSON.parse(row.result_contract_json as string) : null,
      humanReviewStatus: ((row.human_review_status as string) || 'AUTOMATED_EXTRACTION_UNCONFIRMED') as ImagingHumanReviewStatus,
      workerPipelineVersion: (row.worker_pipeline_version as string) || undefined,
      workerId: (row.worker_id as string) || undefined,
      attemptCount: typeof row.attempt_count === 'number' ? row.attempt_count : 0,
      maxAttempts: typeof row.max_attempts === 'number' ? row.max_attempts : 3,
      idempotencyKey: (row.idempotency_key as string) || undefined,
      completionTokenHash: (row.completion_token_hash as string) || undefined,
      leaseExpiresAt: (row.lease_expires_at as string) || undefined,
      resultPersistedAt: (row.result_persisted_at as string) || undefined,
      errorCode: (row.error_code as string) || undefined,
      errorMessage: (row.error_message as string) || undefined,
      requestedBy: row.requested_by as string,
      createdAt: row.created_at as string,
      startedAt: (row.started_at as string) || undefined,
      completedAt: (row.completed_at as string) || undefined,
    };
  }

  public createImagingJob(job: ImagingJobRecord): ImagingJobRecord {
    const stmt = this.db.prepare(`
      INSERT INTO imaging_processing_jobs (
        id, case_id, source_file_id, secondary_file_id, scan_epoch,
        output_mesh_file_id, mirrored_mesh_file_id, job_type, status,
        parameters_json, result_contract_json, human_review_status,
        worker_pipeline_version, worker_id, attempt_count, max_attempts,
        idempotency_key, completion_token_hash, lease_expires_at,
        result_persisted_at, error_code, error_message, requested_by,
        created_at, started_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
    `);

    stmt.run(
      job.id,
      job.caseId,
      job.sourceFileId,
      job.secondaryFileId || null,
      job.scanEpoch || 'post_op',
      job.outputMeshFileId || null,
      job.mirroredMeshFileId || null,
      job.jobType,
      job.status,
      JSON.stringify(job.parameters || {}),
      job.resultContract ? JSON.stringify(job.resultContract) : null,
      job.humanReviewStatus || 'AUTOMATED_EXTRACTION_UNCONFIRMED',
      job.workerPipelineVersion || null,
      job.workerId || null,
      job.attemptCount ?? 0,
      job.maxAttempts ?? 3,
      job.idempotencyKey || null,
      job.completionTokenHash || null,
      job.leaseExpiresAt || null,
      job.resultPersistedAt || null,
      job.errorCode || null,
      job.errorMessage || null,
      job.requestedBy,
      job.createdAt,
      job.startedAt || null,
      job.completedAt || null
    );

    this.logAudit(
      job.caseId,
      job.requestedBy,
      'CREATE_IMAGING_JOB',
      `Queued ${job.jobType} job ${job.id} (${job.scanEpoch}) for source file ${job.sourceFileId}.`
    );

    return this.getImagingJob(job.caseId, job.id)!;
  }

  public getImagingJob(caseId: string, jobId: string): ImagingJobRecord | null {
    const row = this.db
      .prepare('SELECT * FROM imaging_processing_jobs WHERE case_id = ? AND id = ?;')
      .get(caseId, jobId) as Record<string, unknown> | undefined;
    return row ? this.mapImagingJobRow(row) : null;
  }

  public findImagingJobByIdempotencyKey(caseId: string, idempotencyKey: string): ImagingJobRecord | null {
    const row = this.db
      .prepare('SELECT * FROM imaging_processing_jobs WHERE case_id = ? AND idempotency_key = ?;')
      .get(caseId, idempotencyKey) as Record<string, unknown> | undefined;
    return row ? this.mapImagingJobRow(row) : null;
  }

  public listImagingJobsForCase(caseId: string): ImagingJobRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM imaging_processing_jobs WHERE case_id = ? ORDER BY created_at DESC;')
      .all(caseId) as Record<string, unknown>[];
    return rows.map((r) => this.mapImagingJobRow(r));
  }

  public claimNextImagingJob(input: ClaimImagingJobInput): ImagingJobRecord | null {
    const nowIso = new Date().toISOString();
    let candidateRow: Record<string, unknown> | undefined;

    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const filters: string[] = [
        "(status = 'queued' OR (status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at < ? AND attempt_count < max_attempts))",
      ];
      const params: (string | number)[] = [nowIso];

      if (input.caseId) {
        filters.push('case_id = ?');
        params.push(input.caseId);
      }
      if (input.jobId) {
        filters.push('id = ?');
        params.push(input.jobId);
      }

      const sql = `SELECT * FROM imaging_processing_jobs WHERE ${filters.join(' AND ')} ORDER BY created_at ASC LIMIT 1;`;
      candidateRow = this.db.prepare(sql).get(...params) as Record<string, unknown> | undefined;

      if (!candidateRow) {
        this.db.exec('COMMIT;');
        return null;
      }

      const currentAttempt = typeof candidateRow.attempt_count === 'number' ? candidateRow.attempt_count : 0;
      const updateStmt = this.db.prepare(`
        UPDATE imaging_processing_jobs
        SET status = 'running',
            worker_id = ?,
            attempt_count = attempt_count + 1,
            completion_token_hash = ?,
            lease_expires_at = ?,
            started_at = COALESCE(started_at, ?),
            error_code = NULL,
            error_message = NULL
        WHERE id = ? AND attempt_count = ?;
      `);

      const info = updateStmt.run(
        input.workerId,
        input.completionTokenHash,
        input.leaseExpiresAt,
        nowIso,
        candidateRow.id as string,
        currentAttempt
      );

      this.db.exec('COMMIT;');

      if (!info || info.changes === 0) {
        return null;
      }

      return this.getImagingJob(candidateRow.case_id as string, candidateRow.id as string);
    } catch (err) {
      try {
        this.db.exec('ROLLBACK;');
      } catch {
        // Ignore rollback errors
      }
      throw err;
    }
  }

  public updateImagingJob(caseId: string, jobId: string, patch: Partial<ImagingJobRecord>): ImagingJobRecord {
    const existing = this.getImagingJob(caseId, jobId);
    if (!existing) {
      throw new NotFoundError(`Imaging job "${jobId}" not found for case "${caseId}".`);
    }

    const setClauses: string[] = [];
    const values: (string | number | null)[] = [];

    if (patch.status !== undefined) {
      setClauses.push('status = ?');
      values.push(patch.status);
    }
    if (patch.outputMeshFileId !== undefined) {
      setClauses.push('output_mesh_file_id = ?');
      values.push(patch.outputMeshFileId || null);
    }
    if (patch.mirroredMeshFileId !== undefined) {
      setClauses.push('mirrored_mesh_file_id = ?');
      values.push(patch.mirroredMeshFileId || null);
    }
    if (patch.resultContract !== undefined) {
      setClauses.push('result_contract_json = ?');
      values.push(patch.resultContract ? JSON.stringify(patch.resultContract) : null);
    }
    if (patch.humanReviewStatus !== undefined) {
      setClauses.push('human_review_status = ?');
      values.push(patch.humanReviewStatus);
    }
    if (patch.workerPipelineVersion !== undefined) {
      setClauses.push('worker_pipeline_version = ?');
      values.push(patch.workerPipelineVersion || null);
    }
    if ('workerId' in patch) {
      setClauses.push('worker_id = ?');
      values.push(patch.workerId || null);
    }
    if ('completionTokenHash' in patch) {
      setClauses.push('completion_token_hash = ?');
      values.push(patch.completionTokenHash || null);
    }
    if ('leaseExpiresAt' in patch) {
      setClauses.push('lease_expires_at = ?');
      values.push(patch.leaseExpiresAt || null);
    }
    if ('resultPersistedAt' in patch) {
      setClauses.push('result_persisted_at = ?');
      values.push(patch.resultPersistedAt || null);
    }
    if ('errorCode' in patch) {
      setClauses.push('error_code = ?');
      values.push(patch.errorCode || null);
    }
    if ('errorMessage' in patch) {
      setClauses.push('error_message = ?');
      values.push(patch.errorMessage || null);
    }
    if ('startedAt' in patch) {
      setClauses.push('started_at = ?');
      values.push(patch.startedAt || null);
    }
    if ('completedAt' in patch) {
      setClauses.push('completed_at = ?');
      values.push(patch.completedAt || null);
    }

    if (setClauses.length > 0) {
      values.push(caseId, jobId);
      const sql = `UPDATE imaging_processing_jobs SET ${setClauses.join(', ')} WHERE case_id = ? AND id = ?;`;
      this.db.prepare(sql).run(...values);
    }

    return this.getImagingJob(caseId, jobId)!;
  }

  public close(): void {
    this.db.close();
  }
}

// Singleton instance for serverless runtime
let defaultDbInstance: CasesDatabase | null = null;

export function getCasesDatabase(dbPath?: string): CasesDatabase {
  if (dbPath) {
    return new CasesDatabase(dbPath);
  }
  if (!defaultDbInstance) {
    defaultDbInstance = new CasesDatabase();
  }
  return defaultDbInstance;
}

export function resetCasesDatabaseInstance(): void {
  if (defaultDbInstance) {
    defaultDbInstance.close();
    defaultDbInstance = null;
  }
}
