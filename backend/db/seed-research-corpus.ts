/**
 * ADRAB / SADIE — Idempotent Staging Research Corpus Seeder
 *
 * Imports ONLY verified, AI-approved research sources from
 * backend/data/seed-research-corpus.json into Supabase PostgreSQL.
 *
 * Governance & Safety Invariants:
 * - Unapproved / in-review sources (approvedForAi !== true or verificationStatus !== 'approved')
 *   are strictly rejected and excluded.
 * - Existing verified documents are NOT overwritten (idempotent).
 * - Preserves full_text vs abstract_only access levels and clinical vs methodology distinction.
 * - Never prints secret credentials.
 */

import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { PostgresDatabaseAdapter } from './postgres-adapter.js';
import { ResearchDocument, ResearchChunk } from '../types/research-ai.js';

export interface SeedCorpusEntry extends Omit<ResearchDocument, 'chunks'> {
  chunks?: Array<Omit<ResearchChunk, 'documentId'>>;
}

export interface SeedExecutionReport {
  importedDocuments: string[];
  skippedExistingDocuments: string[];
  importedChunksCount: number;
  rejectedSources: Array<{ id: string; title: string; reason: string }>;
}

export async function seedApprovedResearchCorpus(
  adapter: PostgresDatabaseAdapter,
  corpusPath = path.resolve('backend/data/seed-research-corpus.json')
): Promise<SeedExecutionReport> {
  const raw = fs.readFileSync(corpusPath, 'utf-8');
  const entries = JSON.parse(raw) as SeedCorpusEntry[];

  const report: SeedExecutionReport = {
    importedDocuments: [],
    skippedExistingDocuments: [],
    importedChunksCount: 0,
    rejectedSources: [],
  };

  for (const entry of entries) {
    if (entry.verificationStatus !== 'approved' || entry.approvedForAi !== true) {
      report.rejectedSources.push({
        id: entry.id,
        title: entry.title,
        reason: `verificationStatus=${entry.verificationStatus}, approvedForAi=${entry.approvedForAi}`,
      });
      continue;
    }

    const existing = await adapter.getResearchDocumentById(entry.id);
    if (existing) {
      report.skippedExistingDocuments.push(entry.id);
      continue;
    }

    const chunks: ResearchChunk[] = (entry.chunks || []).map((c) => ({
      ...c,
      documentId: entry.id,
    }));

    const doc: ResearchDocument = {
      id: entry.id,
      title: entry.title,
      authors: entry.authors,
      publicationDetails: entry.publicationDetails,
      documentType: entry.documentType,
      accessLevel: entry.accessLevel,
      verificationStatus: entry.verificationStatus,
      approvedForAi: true,
      filePath: entry.filePath,
      abstractText: entry.abstractText,
      governanceNotes: entry.governanceNotes,
      chunks,
    };

    await adapter.insertResearchDocument(doc);
    report.importedDocuments.push(entry.id);
    report.importedChunksCount += chunks.length;
  }

  return report;
}

// CLI execution when invoked directly
const isDirectRun = process.argv[1]?.endsWith('seed-research-corpus.ts') || process.argv[1]?.endsWith('seed-research-corpus.js');
if (isDirectRun) {
  dotenv.config({ path: path.resolve('.env') });
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env');
    process.exit(1);
  }

  const client = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const adapter = new PostgresDatabaseAdapter(client);

  const pass1 = await seedApprovedResearchCorpus(adapter);
  const pass2 = await seedApprovedResearchCorpus(adapter);
  const stats = await adapter.getResearchCorpusStats();

  console.log('SEED_PASS_1:', JSON.stringify(pass1, null, 2));
  console.log('SEED_PASS_2_IDEMPOTENCY:', JSON.stringify({
    importedDocuments: pass2.importedDocuments.length,
    skippedExistingDocuments: pass2.skippedExistingDocuments.length,
    rejectedSources: pass2.rejectedSources.length,
  }));
  console.log('STAGING_CORPUS_STATS:', JSON.stringify(stats));
}

