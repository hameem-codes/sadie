import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

test('Database Migrations: 001_initial_schema.sql exists and creates all required clinical tables', () => {
  const schemaPath = path.resolve('backend/db/migrations/001_initial_schema.sql');
  assert.strictEqual(fs.existsSync(schemaPath), true, 'Schema file must exist');

  const content = fs.readFileSync(schemaPath, 'utf8');

  const requiredTables = [
    'public.profiles',
    'public.cases',
    'public.case_findings',
    'public.case_measurements',
    'public.case_timeline_events',
    'public.case_files',
    'public.case_audit_logs',
    'public.knowledge_documents',
    'public.rubric_criteria',
    'public.copilot_conversations',
    'public.copilot_messages',
  ];

  for (const table of requiredTables) {
    const tableRegex = new RegExp(`CREATE TABLE (IF NOT EXISTS )?${table.replace('.', '\\.')}`, 'i');
    assert.ok(tableRegex.test(content), `Table ${table} must be defined in initial schema`);
  }

  // Check HIPAA/GDPR pseudonymization support (mrn_hash)
  assert.ok(content.includes('mrn_hash'), 'Cases table must support pseudonymized mrn_hash');

  // Check performance indexes
  assert.ok(content.includes('CREATE INDEX IF NOT EXISTS idx_cases_owner'), 'Index on cases.owner_id required');
  assert.ok(content.includes('CREATE INDEX IF NOT EXISTS idx_audit_logs_case'), 'Index on audit_logs.case_id required');
});

test('Database Migrations: 002_rls_security_policies.sql enforces RLS and immutable audit logging', () => {
  const rlsPath = path.resolve('backend/db/migrations/002_rls_security_policies.sql');
  assert.strictEqual(fs.existsSync(rlsPath), true, 'RLS policy file must exist');

  const content = fs.readFileSync(rlsPath, 'utf8');

  const requiredRlsTables = [
    'public.profiles',
    'public.cases',
    'public.case_findings',
    'public.case_measurements',
    'public.case_timeline_events',
    'public.case_files',
    'public.case_audit_logs',
    'public.knowledge_documents',
    'public.rubric_criteria',
    'public.copilot_conversations',
    'public.copilot_messages',
  ];

  for (const table of requiredRlsTables) {
    const rlsRegex = new RegExp(`ALTER TABLE ${table.replace('.', '\\.')} ENABLE ROW LEVEL SECURITY;`, 'i');
    assert.ok(rlsRegex.test(content), `RLS must be enabled on ${table}`);
  }

  // Verify immutable audit log invariants:
  // Must have INSERT policy for audit logs
  assert.ok(content.includes('audit_logs_insert_append_only'), 'Audit logs must have append policy');

  // Must NOT define UPDATE or DELETE policy on case_audit_logs (guaranteeing immutability)
  const auditUpdatePolicy = /CREATE POLICY\s+["']?[^"']+["']?\s+ON\s+public\.case_audit_logs\s+FOR\s+UPDATE/i;
  const auditDeletePolicy = /CREATE POLICY\s+["']?[^"']+["']?\s+ON\s+public\.case_audit_logs\s+FOR\s+DELETE/i;

  assert.strictEqual(auditUpdatePolicy.test(content), false, 'Audit logs must NEVER allow UPDATE');
  assert.strictEqual(auditDeletePolicy.test(content), false, 'Audit logs must NEVER allow DELETE');
});

test('Database Migrations: 003_raw_clinical_records.sql exists and enforces epistemic constraints', () => {
  const clinicalPath = path.resolve('backend/db/migrations/003_raw_clinical_records.sql');
  assert.strictEqual(fs.existsSync(clinicalPath), true, '003_raw_clinical_records.sql must exist');

  const content = fs.readFileSync(clinicalPath, 'utf8');

  const requiredTables = [
    'public.raw_clinical_examinations',
    'public.raw_patient_questionnaires',
    'public.raw_radiological_observations',
  ];

  for (const table of requiredTables) {
    const tableRegex = new RegExp(`CREATE TABLE (IF NOT EXISTS )?${table.replace('.', '\\.')}`, 'i');
    assert.ok(tableRegex.test(content), `Table ${table} must be defined in 003 migration`);
  }

  // Check epistemic states constraint
  assert.ok(content.includes('epistemic_state'), 'Migration 003 must track epistemic states');
  assert.ok(content.includes('observed'), 'Must support observed');
  assert.ok(content.includes('missing'), 'Must support missing');
  assert.ok(content.includes('uncertain'), 'Must support uncertain');
  assert.ok(content.includes('conflicting'), 'Must support conflicting');

  // Verify RLS is enabled on all tables
  for (const table of requiredTables) {
    const rlsRegex = new RegExp(`ALTER TABLE ${table.replace('.', '\\.')} ENABLE ROW LEVEL SECURITY;`, 'i');
    assert.ok(rlsRegex.test(content), `RLS must be enabled on ${table}`);
  }
});

test('Database Migrations: 004_users_knowledge_copilot.sql exists and defines operational extensions', () => {
  const usersPath = path.resolve('backend/db/migrations/004_users_knowledge_copilot.sql');
  assert.strictEqual(fs.existsSync(usersPath), true, '004_users_knowledge_copilot.sql must exist');

  const content = fs.readFileSync(usersPath, 'utf8');

  assert.ok(content.includes('public.profiles'), '004 must index authoritative public.profiles table');
  assert.ok(content.includes('public.rubric_versions'), '004 must define public.rubric_versions');
  assert.ok(content.includes('ENABLE ROW LEVEL SECURITY'), '004 must enable RLS on rubric_versions');
  assert.strictEqual(
    /CREATE TABLE (IF NOT EXISTS )?(public\.)?(users|knowledge_documents|rubric_criteria|copilot_conversations|copilot_messages)\b/i.test(content),
    false,
    '004 must not duplicate tables already defined in 001'
  );
});

test('Database Migrations: 005_research_ai_corpus.sql exists and defines literature governance schema', () => {
  const researchPath = path.resolve('backend/db/migrations/005_research_ai_corpus.sql');
  assert.strictEqual(fs.existsSync(researchPath), true, '005_research_ai_corpus.sql must exist');

  const content = fs.readFileSync(researchPath, 'utf8');

  const requiredTables = [
    'research_documents',
    'research_document_chunks',
    'research_inquiry_logs',
  ];

  for (const table of requiredTables) {
    const tableRegex = new RegExp(`CREATE TABLE (IF NOT EXISTS )?${table}`, 'i');
    assert.ok(tableRegex.test(content), `Table ${table} must be defined in 005 migration`);
  }

  // Check access level, verification status constraints, and RLS
  assert.ok(content.includes('full_text'), 'Must support full_text access level');
  assert.ok(content.includes('abstract_only'), 'Must support abstract_only access level');
  assert.ok(content.includes('approved_for_ai'), 'Must support approved_for_ai gate');
  assert.ok(content.includes('ALTER TABLE public.research_documents ENABLE ROW LEVEL SECURITY'), '005 must enable RLS on research_documents');
  assert.ok(content.includes('ALTER TABLE public.research_document_chunks ENABLE ROW LEVEL SECURITY'), '005 must enable RLS on research_document_chunks');
  assert.ok(content.includes('ALTER TABLE public.research_inquiry_logs ENABLE ROW LEVEL SECURITY'), '005 must enable RLS on research_inquiry_logs');
});

test('Database Migrations: 006_schema_parity_and_operational_sync.sql establishes full model parity', () => {
  const parityPath = path.resolve('backend/db/migrations/006_schema_parity_and_operational_sync.sql');
  assert.strictEqual(fs.existsSync(parityPath), true, '006_schema_parity_and_operational_sync.sql must exist');

  const content = fs.readFileSync(parityPath, 'utf8');

  // Verify operational case columns are added
  const requiredCaseCols = [
    'patient_name',
    'patient_id',
    'stage',
    'procedure',
    'last_updated',
    'primary_surgeon',
    'evaluator',
    'is_shared',
    'needs_attention',
    'attention_reason',
    'notes',
    'is_archived',
    'is_deleted',
  ];

  for (const col of requiredCaseCols) {
    assert.ok(
      content.includes(`ADD COLUMN IF NOT EXISTS ${col}`),
      `Cases table must add column ${col} for application model parity`
    );
  }

  // Verify measurements columns
  assert.ok(content.includes('ADD COLUMN IF NOT EXISTS landmark'), 'Measurements table must support landmark column');
  assert.ok(content.includes('ADD COLUMN IF NOT EXISTS pre_op'), 'Measurements table must support pre_op column');
  assert.ok(content.includes('ADD COLUMN IF NOT EXISTS post_op'), 'Measurements table must support post_op column');

  // Verify files columns
  assert.ok(content.includes('ADD COLUMN IF NOT EXISTS sha256_hash'), 'Files table must support sha256_hash column');
  assert.ok(content.includes('ADD COLUMN IF NOT EXISTS is_key_imaging'), 'Files table must support is_key_imaging column');

  // Verify copilot indexes, no duplicate table definitions, and no permissive USING (TRUE) override
  assert.ok(content.includes('copilot_conversations'), 'Migration 006 must index copilot_conversations');
  assert.ok(content.includes('copilot_messages'), 'Migration 006 must index copilot_messages');
  assert.strictEqual(
    /CREATE TABLE (IF NOT EXISTS )?(public\.)?(copilot_conversations|copilot_messages)\b/i.test(content),
    false,
    '006 must not duplicate copilot tables already defined in 001'
  );
  assert.strictEqual(content.includes('cases_authenticated_select'), false, '006 must not weaken 002 RLS');
});

test('Database Migrations: 007_storage_and_atomic_transactions.sql aligns UUID keys and audit columns', () => {
  const storagePath = path.resolve('backend/db/migrations/007_storage_and_atomic_transactions.sql');
  assert.strictEqual(fs.existsSync(storagePath), true, '007_storage_and_atomic_transactions.sql must exist');

  const content = fs.readFileSync(storagePath, 'utf8');
  assert.ok(content.includes('case_id UUID NOT NULL REFERENCES public.cases(id)'), '007 must use UUID FK to cases(id)');
  assert.ok(content.includes('gen_random_uuid()'), '007 RPC must generate UUID primary keys');
  assert.ok(content.includes('created_at'), '007 RPC must insert created_at into case_audit_logs');
  assert.ok(content.includes('jsonb_build_object'), '007 RPC must insert JSONB details into case_audit_logs');
});

test('Database Migrations: 008_rls_security_hardening.sql removes permissive USING(TRUE) policies and enforces non-recursive isolation', () => {
  const hardeningPath = path.resolve('backend/db/migrations/008_rls_security_hardening.sql');
  assert.strictEqual(fs.existsSync(hardeningPath), true, '008_rls_security_hardening.sql must exist');

  const content = fs.readFileSync(hardeningPath, 'utf8');
  const sqlWithoutComments = content
    .replace(/--.*$/gm, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');

  // Must not introduce any permissive USING (TRUE) or WITH CHECK (TRUE)
  assert.strictEqual(/USING\s*\(\s*TRUE\s*\)/i.test(sqlWithoutComments), false, '008 must NEVER define USING (TRUE)');
  assert.strictEqual(/WITH\s+CHECK\s*\(\s*TRUE\s*\)/i.test(sqlWithoutComments), false, '008 must NEVER define WITH CHECK (TRUE)');

  // Must define non-recursive SECURITY DEFINER helpers with locked search_path
  for (const fn of [
    'is_active_user',
    'is_data_admin',
    'is_chief_surgeon',
    'is_surgical_staff',
    'can_access_case',
    'can_edit_case',
    'confirm_file_upload_atomic',
  ]) {
    assert.ok(content.includes(`public.${fn}`), `008 must define public.${fn}`);
  }
  assert.ok(content.includes('SET search_path = public'), '008 helpers and RPC must lock search_path');

  // Must define explicit case_members & primary_surgeon_id
  assert.ok(content.includes('public.case_members'), '008 must define public.case_members');
  assert.ok(content.includes('primary_surgeon_id'), '008 must add primary_surgeon_id');

  // Must drop permissive policies from 002, 003, 007
  for (const oldPolicy of [
    'profiles_select_authenticated',
    'profiles_update_self_or_admin',
    'cases_select_clinical_staff',
    'case_findings_select',
    'case_measurements_select',
    'case_timeline_select',
    'case_files_select',
    'audit_logs_select_leadership',
    'raw_exams_select',
    'raw_quest_select',
    'raw_rad_select',
    'raw_rad_verify_authorized',
    'upload_sessions_authenticated_select',
    'upload_sessions_authenticated_update',
  ]) {
    assert.ok(content.includes(`DROP POLICY IF EXISTS "${oldPolicy}"`), `008 must drop permissive policy ${oldPolicy}`);
  }

  // Must harden profiles policies and audit log read isolation
  for (const policyName of [
    'profiles_insert_admin_only',
    'profiles_delete_admin_only',
    'audit_logs_select_authorized',
  ]) {
    assert.ok(content.includes(`"${policyName}"`), `008 must define hardened policy ${policyName}`);
  }

  // Must preserve append-only case_audit_logs (no UPDATE or DELETE policy)
  assert.strictEqual(/CREATE POLICY\s+["']?[^"']+["']?\s+ON\s+public\.case_audit_logs\s+FOR\s+UPDATE/i.test(content), false);
  assert.strictEqual(/CREATE POLICY\s+["']?[^"']+["']?\s+ON\s+public\.case_audit_logs\s+FOR\s+DELETE/i.test(content), false);

  // Must prevent self-privilege & identity escalation on profiles
  assert.ok(content.includes('trg_profiles_prevent_escalation'), '008 must prevent non-admin profile escalation');
  assert.ok(content.includes('NEW.id IS DISTINCT FROM OLD.id'), '008 trigger must protect profile id');
  assert.ok(content.includes('NEW.email IS DISTINCT FROM OLD.email'), '008 trigger must protect profile email');

  // Must lock down RPC & SECURITY DEFINER function EXECUTE ACLs from PUBLIC and anon
  assert.ok(
    content.includes("request.jwt.claim.role"),
    '008 confirm_file_upload_atomic must validate trusted service role before allowing NULL auth.uid()'
  );
  for (const fnSig of [
    'public.is_active_user()',
    'public.is_data_admin()',
    'public.is_chief_surgeon()',
    'public.is_surgical_staff()',
    'public.current_user_role()',
    'public.can_access_case(UUID)',
    'public.can_edit_case(UUID)',
    'public.confirm_file_upload_atomic(TEXT, BIGINT, TEXT, TEXT, UUID)',
  ]) {
    assert.ok(
      content.includes(`REVOKE ALL ON FUNCTION ${fnSig} FROM PUBLIC, anon;`),
      `008 must revoke PUBLIC/anon EXECUTE on ${fnSig}`
    );
    assert.ok(
      content.includes(`GRANT EXECUTE ON FUNCTION ${fnSig} TO authenticated, service_role;`),
      `008 must grant authenticated/service_role EXECUTE on ${fnSig}`
    );
  }
  assert.ok(
    content.includes('REVOKE ALL ON FUNCTION public.prevent_profile_privilege_escalation() FROM PUBLIC, anon, authenticated;'),
    '008 must revoke PUBLIC/anon/authenticated EXECUTE on trigger function'
  );

  // Must explicitly parenthesize case_files_insert_authorized uploader clause
  assert.ok(
    /\(\s*\(\s*uploader_id IS NULL OR uploader_id = auth\.uid\(\)\s*\)\s*AND\s*\(\s*uploaded_by IS NULL OR uploaded_by = auth\.uid\(\)\s*\)\s*\)\s*OR public\.is_data_admin\(\)/i.test(
      content
    ),
    '008 case_files_insert_authorized must explicitly parenthesize uploader conditions'
  );
});



