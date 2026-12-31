/**
 * ADRAB / SADIE Backend — Non-Clinical Research AI Types & Governance Schema
 *
 * Defines the domain model for research document tracking, evidence ingestion,
 * full-text vs abstract-only access classification, verification governance,
 * and citation provenance.
 *
 * SAFETY INVARIANT:
 * This domain model is strictly for non-clinical research literature retrieval.
 * It contains NO fields for rubric scoring, healing predictions, patient grading,
 * or treatment recommendations.
 */

export type DocumentType =
  | 'book'
  | 'journal_article'
  | 'consensus_guideline'
  | 'systematic_review'
  | 'trial_report';

export type AccessLevel = 'full_text' | 'abstract_only';

export type VerificationStatus = 'approved' | 'in_review' | 'rejected' | 'retracted';

export type EvidenceCategory =
  | 'clinical_maxillofacial_research'
  | 'surgical_textbook'
  | 'delphi_consensus_methodology'
  | 'credentialing_methodology'
  | 'other';

export interface PublicationDetails {
  journalOrPublisher: string;
  year: number;
  volume?: string;
  issue?: string;
  pages?: string;
  doi?: string;
  isbn?: string;
  url?: string;
}

export interface ResearchDocument {
  id: string;
  title: string;
  authors: string[];
  publicationDetails: PublicationDetails;
  documentType: DocumentType;
  accessLevel: AccessLevel;
  verificationStatus: VerificationStatus;
  approvedForAi: boolean;
  filePath?: string;
  abstractText?: string;
  governanceNotes?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ResearchChunk {
  id: string;
  documentId: string;
  sectionTitle: string;
  pageStart?: string;
  pageEnd?: string;
  content: string;
  keywords: string[];
  createdAt?: string;
}

export interface CitationItem {
  documentId: string;
  title: string;
  authors: string[];
  year: number;
  venue: string;
  doiOrUrl?: string;
  sectionTitle?: string;
  pageRange?: string;
  accessLevel: AccessLevel;
  verificationStatus: VerificationStatus;
  evidenceCategory?: EvidenceCategory;
  relevanceScore: number;
}

export interface ResearchQueryFilter {
  documentType?: DocumentType;
  accessLevel?: AccessLevel;
  evidenceCategory?: EvidenceCategory;
  maxResults?: number;
}

export interface ResearchQueryInput {
  query: string;
  filter?: ResearchQueryFilter;
}

export interface ResearchExcerpt {
  documentId: string;
  title: string;
  sectionTitle: string;
  pageRange?: string;
  accessLevel: AccessLevel;
  evidenceCategory?: EvidenceCategory;
  content: string;
}

export interface ResearchQueryResult {
  query: string;
  evidenceFound: boolean;
  answer: string;
  citations: CitationItem[];
  excerpts?: ResearchExcerpt[];
  distinctionNote: string;
  unsupportedReason?: string;
  guardrailStatus: 'enforced';
  timestamp: string;
}

export interface ResearchCorpusStats {
  totalDocuments: number;
  approvedForAi: number;
  inReview: number;
  rejected: number;
  fullTextCount: number;
  abstractOnlyCount: number;
  totalChunks: number;
}

