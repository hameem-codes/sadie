/**
 * ADRAB / SADIE — Idempotent Staging Clinical Papers Importer (In-Review Only)
 *
 * Imports the 14 previously registered clinical maxillofacial research papers
 * (PAP-001 through PAP-014) from data/extracted/research_paper_registry.csv and
 * data/extracted/research_evidence_batch_01.csv into sadie-staging1.
 *
 * MANDATORY GOVERNANCE INVARIANTS:
 * - ALL 14 imported papers MUST have verificationStatus = 'in_review' and approvedForAi = false.
 * - Never auto-approves or promotes any paper for AI retrieval.
 * - Preserves existing 16 staging documents (2 textbooks + 14 methodology refs).
 * - Never fabricates abstracts, full-text chunks, or page numbers.
 */

import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { PostgresDatabaseAdapter } from './postgres-adapter.js';
import { ResearchDocument, ResearchChunk, DocumentType, AccessLevel } from '../types/research-ai.js';

function parseCsv(content: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (inQuotes) {
      if (ch === '"' && content[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && content[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((c) => c.length > 0)) rows.push(row);
  }

  const headers = rows[0] || [];
  return rows.slice(1).map((r) => {
    const obj: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      obj[headers[j]] = (r[j] || '').trim();
    }
    return obj;
  });
}

function mapDomainCategory(paperId: string): string {
  if (['PAP-001', 'PAP-002'].includes(paperId)) return 'ZMC symmetry and reconstruction';
  if (['PAP-003', 'PAP-004', 'PAP-005'].includes(paperId)) return 'Orbital reconstruction and enophthalmos';
  if (['PAP-006', 'PAP-007', 'PAP-008', 'PAP-014'].includes(paperId)) return 'Mandibular and condylar fracture outcomes';
  if (['PAP-009', 'PAP-010', 'PAP-011'].includes(paperId)) return 'Fixation and plate complications';
  if (['PAP-012', 'PAP-013'].includes(paperId)) return 'Postoperative patient-reported outcomes';
  return 'Clinical maxillofacial research';
}

function mapDocumentType(studyDesign: string): DocumentType {
  const lower = studyDesign.toLowerCase();
  if (lower.includes('randomized') || lower.includes('trial')) return 'trial_report';
  if (lower.includes('systematic review')) return 'systematic_review';
  return 'journal_article';
}

export async function importClinicalPapersForReview(adapter: PostgresDatabaseAdapter) {
  const regRaw = fs.readFileSync(path.resolve('data/extracted/research_paper_registry.csv'), 'utf-8');
  const evdRaw = fs.readFileSync(path.resolve('data/extracted/research_evidence_batch_01.csv'), 'utf-8');

  const papers = parseCsv(regRaw);
  const evidenceRows = parseCsv(evdRaw);
  const evdByPaper = new Map<string, Record<string, string>>();
  for (const e of evidenceRows) {
    evdByPaper.set(e.paper_id, e);
  }

  const imported: string[] = [];
  const skippedExisting: string[] = [];

  for (const p of papers) {
    const id = p.paper_id;
    const existing = await adapter.getResearchDocumentById(id);
    if (existing) {
      skippedExisting.push(id);
      continue;
    }

    const evd = evdByPaper.get(id);
    const isFullTextPmc = p.full_text_access_status.toLowerCase().includes('open access');
    const accessLevel: AccessLevel = isFullTextPmc ? 'full_text' : 'abstract_only';

    // Apply verified bibliographic correction for PAP-005 per research_batch_01_verification_audit.md
    const authorsStr =
      id === 'PAP-005'
        ? 'Bly RA, Chang SH, Cudejkova M, Liu JJ, Moe KS'
        : p.authors;
    const authors = authorsStr.split(',').map((a) => a.trim()).filter(Boolean);

    const domainLabel = mapDomainCategory(id);
    const summaryText = evd
      ? `${evd.explicit_outcome_definition} Verified finding: ${evd.reported_results_and_uncertainty} Limitations: ${evd.study_limitations}`
      : 'Verified bibliographic metadata only; extracted findings unavailable.';

    const chunk: ResearchChunk = {
      id: `CHUNK-${id}-01`,
      documentId: id,
      sectionTitle: `${domainLabel} — Verified Evidence Summary (${evd?.exact_source_location || p.volume_issue_pages})`,
      pageStart: p.volume_issue_pages || undefined,
      content: summaryText,
      keywords: [
        domainLabel.toLowerCase(),
        p.fracture_region.toLowerCase(),
        p.outcome_domains.toLowerCase(),
        id.toLowerCase(),
      ].filter(Boolean),
    };

    const doc: ResearchDocument = {
      id,
      title: p.title,
      authors,
      publicationDetails: {
        journalOrPublisher: p.journal,
        year: parseInt(p.year, 10) || 2000,
        pages: p.volume_issue_pages || undefined,
        doi: p.doi || undefined,
        url: p.pmcid && p.pmcid !== 'NOT REPORTED'
          ? `https://pmc.ncbi.nlm.nih.gov/articles/${p.pmcid}/`
          : p.pmid
          ? `https://pubmed.ncbi.nlm.nih.gov/${p.pmid}/`
          : undefined,
      },
      documentType: mapDocumentType(p.study_design),
      accessLevel,
      verificationStatus: 'in_review',
      approvedForAi: false,
      abstractText: summaryText,
      governanceNotes: `Category: ${domainLabel}. Registry status: ${p.verification_status}; Access: ${p.full_text_access_status}; PMID: ${p.pmid}; PMCID: ${p.pmcid}. Original PDF not stored locally in references/originals/. Staged as in_review (approved_for_ai=false) pending surgeon approval.`,
      chunks: [chunk],
    };

    await adapter.insertResearchDocument(doc);
    imported.push(id);
  }

  return { imported, skippedExisting };
}

const isDirectRun =
  process.argv[1]?.endsWith('seed-clinical-papers-review.ts') ||
  process.argv[1]?.endsWith('seed-clinical-papers-review.js');

if (isDirectRun) {
  dotenv.config({ path: path.resolve('.env') });
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env');
    process.exit(1);
  }

  // Safety check: target sadie-staging1 only
  if (!url.includes('uwbxalyhjroizaenjzcn')) {
    console.error('ABORT: Target project is not sadie-staging1 (uwbxalyhjroizaenjzcn).');
    process.exit(1);
  }

  const client = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const adapter = new PostgresDatabaseAdapter(client);

  const pass1 = await importClinicalPapersForReview(adapter);
  const pass2 = await importClinicalPapersForReview(adapter);
  const stats = await adapter.getResearchCorpusStats();

  // Verify PAP-001..PAP-014 statuses directly
  const { data: papRows, error: papErr } = await client
    .from('research_documents')
    .select('id, access_level, verification_status, approved_for_ai')
    .like('id', 'PAP-%')
    .order('id');
  if (papErr) throw papErr;

  console.log('IMPORT_PASS_1:', JSON.stringify(pass1));
  console.log('IMPORT_PASS_2_IDEMPOTENCY:', JSON.stringify({ imported: pass2.imported.length, skippedExisting: pass2.skippedExisting.length }));
  console.log('PAP_VERIFICATION:', JSON.stringify({
    count: papRows?.length,
    allInReview: papRows?.every((r) => r.verification_status === 'in_review'),
    allUnapproved: papRows?.every((r) => r.approved_for_ai === 0),
    fullTextIds: papRows?.filter((r) => r.access_level === 'full_text').map((r) => r.id),
    abstractOnlyCount: papRows?.filter((r) => r.access_level === 'abstract_only').length,
  }));
  console.log('STAGING_CORPUS_STATS:', JSON.stringify(stats));
}

