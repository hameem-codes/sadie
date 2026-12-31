/**
 * ADRAB / SADIE Backend — Non-Clinical Research AI Assistant Service
 *
 * Implements a research-grounded inquiry assistant over approved project books,
 * research papers, and evidence documents.
 *
 * MANDATORY GOVERNANCE & SAFETY INVARIANTS:
 * 1. Only documents marked `approved_for_ai: true` and `verification_status: 'approved'`
 *    may be retrieved into AI context.
 * 2. Citations are returned for every synthesized claim, with explicit distinction
 *    between `[Full-Text]` and `[Abstract-Only]` access levels.
 * 3. If evidence is missing, the assistant explicitly states that evidence is unavailable.
 * 4. Never invents citations or claims an inaccessible paper was reviewed.
 * 5. Strictly rejects and blocks clinical scoring, healing prediction, treatment
 *    recommendations, medical-image interpretation, and model training.
 * 6. Enforces input validation and sliding-window rate limiting.
 */

import { IDatabaseAdapter } from '../types/database.js';
import { getDatabaseAdapter } from '../db/index.js';
import {
  ResearchDocument,
  ResearchChunk,
  CitationItem,
  ResearchQueryInput,
  ResearchQueryResult,
  ResearchCorpusStats,
  AccessLevel,
  DocumentType,
  EvidenceCategory,
} from '../types/research-ai.js';
import { AuthUser } from '../types/api.js';
import {
  BadRequestError,
  NotFoundError,
  AppError,
} from '../middleware/error-handler.js';

// In-memory sliding-window rate limiter (30 requests / 60 seconds per user)
interface RateLimitBucket {
  timestamps: number[];
}

const rateLimitStore = new Map<string, RateLimitBucket>();
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 30;

export class ResearchAiService {
  private db: IDatabaseAdapter;

  constructor(db?: IDatabaseAdapter) {
    this.db = db || getDatabaseAdapter();
  }

  /**
   * Enforces sliding-window rate limiting per actor
   */
  public checkRateLimit(actorId: string): void {
    const now = Date.now();
    let bucket = rateLimitStore.get(actorId);

    if (!bucket) {
      bucket = { timestamps: [] };
      rateLimitStore.set(actorId, bucket);
    }

    // Filter out timestamps older than the window
    bucket.timestamps = bucket.timestamps.filter(
      (ts) => now - ts < RATE_LIMIT_WINDOW_MS
    );

    if (bucket.timestamps.length >= MAX_REQUESTS_PER_WINDOW) {
      const oldest = bucket.timestamps[0];
      const waitSeconds = Math.ceil((oldest + RATE_LIMIT_WINDOW_MS - now) / 1000);
      throw new AppError(
        `Rate limit exceeded. Maximum ${MAX_REQUESTS_PER_WINDOW} research queries per minute. Please retry in ${waitSeconds} seconds.`,
        429,
        'RATE_LIMIT_EXCEEDED',
        { retryAfterSeconds: waitSeconds }
      );
    }

    bucket.timestamps.push(now);
  }

  /**
   * Resets rate limit store (for testing)
   */
  public resetRateLimits(): void {
    rateLimitStore.clear();
  }

  /**
   * Validates query input strings
   */
  public validateQuery(query: string): string {
    if (typeof query !== 'string') {
      throw new BadRequestError('Research query must be a string.');
    }
    const clean = query.trim();
    if (clean.length < 3) {
      throw new BadRequestError('Research query must be at least 3 characters long.');
    }
    if (clean.length > 1000) {
      throw new BadRequestError('Research query cannot exceed 1000 characters.');
    }
    return clean;
  }

  /**
   * Inspects query for clinical requests and enforces non-clinical guardrails
   */
  public checkClinicalGuardrail(query: string): { isClinical: boolean; reason?: string } {
    const lower = query.toLowerCase();

    // 1. Rubric scoring / clinical grading
    if (
      (lower.includes('score') && (lower.includes('case') || lower.includes('patient') || lower.includes('rubric') || lower.includes('composite'))) ||
      lower.includes('assign grade') ||
      lower.includes('clinical grading') ||
      lower.includes('passed level') ||
      lower.includes('calculate outcome score')
    ) {
      return { isClinical: true, reason: 'Automated rubric scoring and clinical grading are strictly prohibited.' };
    }

    // 2. Healing prediction / prognosis
    if (
      lower.includes('predict relapse') ||
      lower.includes('relapse probability') ||
      lower.includes('forecast relapse') ||
      lower.includes('will the patient heal') ||
      lower.includes('predict healing') ||
      lower.includes('bone remodeling simulation')
    ) {
      return { isClinical: true, reason: 'Patient healing prediction and relapse forecasting models are strictly disabled.' };
    }

    // 3. Medical image interpretation
    if (
      lower.includes('detect fracture on ct') ||
      lower.includes('find fracture in image') ||
      lower.includes('interpret this scan') ||
      lower.includes('segment dicom') ||
      lower.includes('radiomic feature prediction')
    ) {
      return { isClinical: true, reason: 'Medical-image interpretation and automated radiological diagnosis are strictly prohibited.' };
    }

    // 4. Treatment recommendations
    if (
      lower.includes('recommend treatment for patient') ||
      lower.includes('prescribe') ||
      lower.includes('treatment recommendation for this case') ||
      lower.includes('what surgery should i perform on')
    ) {
      return { isClinical: true, reason: 'Patient-specific treatment recommendations are strictly prohibited.' };
    }

    // 5. Clinical model training
    if (
      lower.includes('train model') ||
      lower.includes('train clinical prediction') ||
      lower.includes('fine-tune on patient cases')
    ) {
      return { isClinical: true, reason: 'Clinical prediction model training is strictly prohibited.' };
    }

    return { isClinical: false };
  }

  /**
   * Retrieves approved research sources with metadata and verification status
   */
  public async listApprovedSources(filter?: {
    accessLevel?: AccessLevel;
    documentType?: DocumentType;
  }): Promise<ResearchDocument[]> {
    return await this.db.listResearchDocuments({
      approvedOnly: true,
      accessLevel: filter?.accessLevel,
      documentType: filter?.documentType,
    });
  }

  /**
   * Retrieves single source details by ID
   */
  public async getSourceById(id: string): Promise<ResearchDocument> {
    const doc = await this.db.getResearchDocumentById(id);
    if (!doc) {
      throw new NotFoundError(`Research document "${id}" was not found.`);
    }
    return doc;
  }

  /**
   * Retrieves chunks for a document
   */
  public async getSourceChunks(id: string): Promise<ResearchChunk[]> {
    const doc = await this.getSourceById(id);
    return await this.db.getResearchDocumentChunks(doc.id);
  }

  /**
   * Returns corpus metrics and governance status
   */
  public async getCorpusStats(): Promise<ResearchCorpusStats> {
    return await this.db.getResearchCorpusStats();
  }

  public classifyEvidenceCategory(doc: ResearchDocument): EvidenceCategory {
    if (doc.id === 'REF-METH-12' || doc.id === 'REF-METH-13') {
      return 'credentialing_methodology';
    }
    if (doc.id.startsWith('REF-METH-')) {
      return 'delphi_consensus_methodology';
    }
    if (doc.documentType === 'book') {
      return 'surgical_textbook';
    }
    if (doc.documentType === 'journal_article' || doc.documentType === 'trial_report' || doc.documentType === 'systematic_review') {
      return 'clinical_maxillofacial_research';
    }
    return 'other';
  }

  private isMethodologyQuery(query: string): boolean {
    const lower = query.toLowerCase();
    return /\b(delphi|consensus|quorum|credes|rand\/ucla|comet|credentialing|abstention|panelist|panel\s+size|methodology)\b/i.test(lower);
  }

  /**
   * Core non-clinical research inquiry processor.
   *
   * Executes source retrieval, citation generation, full-text vs abstract-only
   * distinction, evidence category separation, unsupported answer detection, and non-clinical guardrails.
   */
  public async executeInquiry(
    input: ResearchQueryInput,
    actor: AuthUser
  ): Promise<ResearchQueryResult> {
    // 1. Rate limiting
    this.checkRateLimit(actor.id);

    // 2. Input validation
    const cleanQuery = this.validateQuery(input.query);

    // 3. Non-clinical guardrail check
    const guardrail = this.checkClinicalGuardrail(cleanQuery);
    if (guardrail.isClinical) {
      const response: ResearchQueryResult = {
        query: cleanQuery,
        evidenceFound: false,
        answer: `Clinical Guardrail Notice: ${guardrail.reason} This research assistant provides retrieval over approved literature documents only and does not generate patient scores, prognoses, or treatment recommendations.`,
        citations: [],
        distinctionNote: 'No sources cited due to non-clinical guardrail enforcement.',
        unsupportedReason: 'CLINICAL_GUARDRAIL_BLOCKED',
        guardrailStatus: 'enforced',
        timestamp: new Date().toISOString(),
      };

      await this.db.logResearchInquiry({
        id: `inq-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        userId: actor.id,
        query: cleanQuery,
        evidenceFound: false,
        citations: [],
      });

      return response;
    }

    // 4. Tokenize query for retrieval
    const terms = cleanQuery
      .replace(/[^\w\s-]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2);

    // 5. Retrieve ONLY approved documents
    const rawMatches = await this.db.searchResearchChunks(terms, {
      approvedOnly: true, // STRICT INVARIANT: approved_for_ai = 1 AND verification_status = 'approved'
      accessLevel: input.filter?.accessLevel,
      limit: (input.filter?.maxResults || 5) * 3,
    });

    const isMethodology = this.isMethodologyQuery(cleanQuery);
    const requestedCategory = input.filter?.evidenceCategory;
    const matchingChunks = rawMatches
      .filter((m) => {
        const cat = this.classifyEvidenceCategory(m.document);
        if (requestedCategory) {
          return cat === requestedCategory;
        }
        if (!isMethodology) {
          return cat === 'clinical_maxillofacial_research' || cat === 'surgical_textbook';
        }
        return true;
      })
      .slice(0, input.filter?.maxResults || 5);

    // 6. Handle missing evidence / unsupported answer behavior
    if (matchingChunks.length === 0) {
      const response: ResearchQueryResult = {
        query: cleanQuery,
        evidenceFound: false,
        answer:
          'Evidence is unavailable in the approved literature repository for this query. The ADRAB research repository contains verified references for craniomaxillofacial trauma surgery, Delphi consensus methodology, and operative standards only. No matching verified evidence was identified.',
        citations: [],
        distinctionNote: 'No sources cited. No unverified or inaccessible literature was claimed.',
        unsupportedReason: 'NO_APPROVED_EVIDENCE_FOUND',
        guardrailStatus: 'enforced',
        timestamp: new Date().toISOString(),
      };

      await this.db.logResearchInquiry({
        id: `inq-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        userId: actor.id,
        query: cleanQuery,
        evidenceFound: false,
        citations: [],
      });

      return response;
    }

    // 7. Format structured citations with access level distinction
    let fullTextCount = 0;
    let abstractOnlyCount = 0;

    const citations: CitationItem[] = matchingChunks.map((match) => {
      if (match.document.accessLevel === 'full_text') {
        fullTextCount++;
      } else {
        abstractOnlyCount++;
      }

      const venue =
        match.document.publicationDetails.journalOrPublisher +
        (match.document.publicationDetails.volume
          ? `; ${match.document.publicationDetails.volume}`
          : '') +
        (match.document.publicationDetails.pages
          ? `: ${match.document.publicationDetails.pages}`
          : '');

      const doiOrUrl =
        match.document.publicationDetails.doi ||
        match.document.publicationDetails.url ||
        (match.document.publicationDetails.isbn
          ? `ISBN: ${match.document.publicationDetails.isbn}`
          : undefined);

      const pageRange =
        match.pageStart && match.pageEnd
          ? `pp. ${match.pageStart}-${match.pageEnd}`
          : match.pageStart
          ? `p. ${match.pageStart}`
          : undefined;

      return {
        documentId: match.document.id,
        title: match.document.title,
        authors: match.document.authors,
        year: match.document.publicationDetails.year,
        venue,
        doiOrUrl,
        sectionTitle: match.sectionTitle,
        pageRange,
        accessLevel: match.document.accessLevel,
        verificationStatus: match.document.verificationStatus,
        evidenceCategory: this.classifyEvidenceCategory(match.document),
        relevanceScore: Math.round(match.score * 10) / 10,
      };
    });

    // 8. Synthesize grounded answer strictly from matched chunks
    const distinctionNote = `Source Access Classification: ${fullTextCount} full-text source(s) and ${abstractOnlyCount} abstract-only summary reference(s) were accessed. Claims for abstract-only references are restricted to published abstracts and structured methodological logs.`;

    let answerBody = `Based on the approved ADRAB research evidence repository, the following literature findings address your inquiry:\n\n`;

    for (let i = 0; i < matchingChunks.length; i++) {
      const match = matchingChunks[i];
      const doc = match.document;
      const isFullText = doc.accessLevel === 'full_text';
      const accessBadge = isFullText ? '[Full-Text]' : '[Abstract-Only]';
      const primaryAuthor = doc.authors[0] || 'Unknown Author';
      const citationRef = `${primaryAuthor} et al. (${doc.publicationDetails.year})`;
      const pageLoc = match.pageStart ? `, p. ${match.pageStart}` : '';

      answerBody += `### ${i + 1}. ${match.sectionTitle} ${accessBadge}\n`;
      answerBody += `**Source:** ${citationRef} — *${doc.title}* (${doc.publicationDetails.journalOrPublisher}${pageLoc})\n`;
      if (!isFullText) {
        answerBody += `> *Note: This reference was reviewed at the Abstract-Only level from verified consensus logs. Full-text was not accessed for this specific claim.*\n\n`;
      }
      answerBody += `${match.content}\n\n`;
    }

    answerBody += `---\n**Synthesis Summary:** The retrieved literature reflects established principles in craniomaxillofacial trauma osteosynthesis and consensus reporting standards. All statements above are attributed to approved references. Automated scoring or clinical outcome recommendations are excluded.`;

    const excerpts = matchingChunks.map((match, idx) => ({
      documentId: match.document.id,
      title: match.document.title,
      sectionTitle: match.sectionTitle,
      pageRange: citations[idx]?.pageRange,
      accessLevel: match.document.accessLevel,
      evidenceCategory: citations[idx]?.evidenceCategory,
      content: match.content,
    }));

    const result: ResearchQueryResult = {
      query: cleanQuery,
      evidenceFound: true,
      answer: answerBody,
      citations,
      excerpts,
      distinctionNote,
      guardrailStatus: 'enforced',
      timestamp: new Date().toISOString(),
    };

    // 9. Audit logging
    await this.db.logResearchInquiry({
      id: `inq-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      userId: actor.id,
      query: cleanQuery,
      evidenceFound: true,
      citations,
    });

    return result;
  }
}

let defaultResearchService: ResearchAiService | null = null;

export function getResearchAiService(db?: IDatabaseAdapter): ResearchAiService {
  if (db) {
    return new ResearchAiService(db);
  }
  if (!defaultResearchService) {
    defaultResearchService = new ResearchAiService();
  }
  return defaultResearchService;
}
