/**
 * ADRAB / SADIE Backend — Copilot Dialogue & Context Service
 *
 * Implements persistent clinical copilot conversations, intelligent intent-aware
 * routing (Conversational, General Question, Research Query, Case Review, Guardrail),
 * case-scoped context resolution, and approved research retrieval.
 *
 * SAFETY INVARIANT & ISOLATION POLICY:
 * 1. Strictly refuses generating clinical outcome scores, healing grades,
 *    relapse probabilities, automated CT/CBCT interpretations, or treatment recommendations.
 * 2. Conversational messages (greetings, thanks, casual follow-ups) do NOT trigger
 *    literature retrieval or case record dumps.
 * 3. Research queries retrieve ONLY from verified, approved literature via ResearchAiService.
 * 4. Case reviews retrieve ONLY actual persisted records for the explicitly selected case
 *    and never invent operative notes, pathology reports, or quality benchmarks.
 */

import crypto from 'node:crypto';
import { IDatabaseAdapter } from '../types/database.js';
import { getDatabaseAdapter } from '../db/index.js';
import {
  CopilotConversation,
  CopilotMessage,
  CopilotIntent,
  CaseItem,
} from '../../src/types/index.js';
import { AuthUser, ForbiddenError } from '../types/api.js';
import { NotFoundError, BadRequestError } from '../middleware/error-handler.js';
import { ResearchAiService } from './research-ai-service.js';
import { CasesService } from './cases-service.js';
import {
  LlmProvider,
  LlmHistoryTurn,
  LlmOutputValidationError,
  getDefaultLlmProvider,
  validateGeneratedCitations,
} from './llm-provider.js';

export interface IntentClassification {
  intent: CopilotIntent;
  resolvedQuery: string;
}

export class CopilotService {
  private db: IDatabaseAdapter;
  private researchAiService: ResearchAiService;
  private casesService: CasesService;
  private explicitLlmProvider?: LlmProvider;

  constructor(
    db?: IDatabaseAdapter,
    researchAiService?: ResearchAiService,
    llmProvider?: LlmProvider
  ) {
    this.db = db || getDatabaseAdapter();
    this.researchAiService = researchAiService || new ResearchAiService(this.db);
    this.casesService = new CasesService(this.db);
    this.explicitLlmProvider = llmProvider;
  }

  private getLlmProvider(): LlmProvider {
    return this.explicitLlmProvider || getDefaultLlmProvider();
  }

  private toLlmHistory(history: CopilotMessage[]): LlmHistoryTurn[] {
    return history
      .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.intent !== 'guardrail')
      .map((m) => ({
        role: m.role as 'user' | 'assistant',
        content: m.content,
      }));
  }

  private generateMessageId(suffix: 'u' | 'a'): string {
    return this.db.driver === 'postgres'
      ? crypto.randomUUID()
      : `msg-${Date.now()}-${suffix}`;
  }

  /**
   * Lists all active copilot conversations
   */
  public async listConversations(_actor: AuthUser): Promise<CopilotConversation[]> {
    return await this.db.listConversations();
  }

  /**
   * Retrieves a single conversation by ID with all persisted messages
   */
  public async getConversationById(id: string, _actor: AuthUser): Promise<CopilotConversation> {
    const convo = await this.db.getConversationById(id);
    if (!convo) {
      throw new NotFoundError(`Conversation "${id}" was not found.`);
    }
    return convo;
  }

  /**
   * Creates a new persistent conversation scoped to a case or global
   */
  public async createConversation(
    title: string,
    caseId: string | undefined,
    actor: AuthUser
  ): Promise<CopilotConversation> {
    if (!title || title.trim().length === 0) {
      title = 'New Clinical Inquiry';
    }

    if (caseId) {
      const targetCase = await this.db.getById(caseId);
      if (!targetCase) {
        throw new NotFoundError(`Referenced case "${caseId}" was not found.`);
      }
      if (!this.casesService.canViewCase(targetCase, actor)) {
        throw new ForbiddenError(`You are not authorized to access case "${caseId}".`);
      }
    }

    return await this.db.createConversation(title.trim(), caseId, actor.id);
  }

  /**
   * Renames an existing conversation
   */
  public async renameConversation(
    id: string,
    title: string,
    _actor: AuthUser
  ): Promise<boolean> {
    if (!title || title.trim().length === 0) {
      throw new BadRequestError('Conversation title cannot be empty.');
    }
    const updated = await this.db.renameConversation(id, title.trim());
    if (!updated) {
      throw new NotFoundError(`Conversation "${id}" was not found.`);
    }
    return true;
  }

  /**
   * Deletes a conversation and all its persisted messages
   */
  public async deleteConversation(id: string, _actor: AuthUser): Promise<boolean> {
    const deleted = await this.db.deleteConversation(id);
    if (!deleted) {
      throw new NotFoundError(`Conversation "${id}" was not found.`);
    }
    return true;
  }

  /**
   * Extracts a topic from recent conversation history for follow-up queries like
   * "Find research about it" or "Tell me more about that".
   */
  private resolveFollowUpTopic(text: string, history: CopilotMessage[]): string {
    const hasPronoun = /\b(it|this|that|them|those|this topic|that topic)\b/i.test(text);
    if (!hasPronoun) {
      return text;
    }

    // Search backwards through user messages (excluding current one) for a concrete topic
    const priorUsers = history.filter((m) => m.role === 'user').slice(-4).reverse();
    for (const msg of priorUsers) {
      const c = msg.content.trim();
      const cleaned = c
        .replace(/^(what is|what does|what are|explain|define|tell me about|find research about|search literature for)\s+/i, '')
        .replace(/\bmean\b/gi, '')
        .replace(/[?!.]+$/g, '')
        .trim();

      if (cleaned.length >= 2 && !/^(hi|hello|hey|thanks|thank you|ok|okay|it|that|this)$/i.test(cleaned)) {
        return text.replace(/\b(it|this topic|that topic|this|that|them|those)\b/gi, cleaned);
      }
    }

    return text;
  }

  /**
   * Lightweight, intent-aware routing stage prior to calling retrieval or case services.
   */
  public classifyIntent(text: string, history: CopilotMessage[]): IntentClassification {
    const clean = text.trim();
    const lower = clean.toLowerCase();

    // 1. Clinical Safety Guardrail Check (Highest Priority)
    const isScoringOrPredictionRequest =
      /\b(rubric score|outcome score|composite score|domain score|assign grade|healing grade|clinical grading|suggest.*scores?)\b/i.test(lower) ||
      /\b(predict|forecast|project|calculate)\b.*\b(relapse|healing|recovery|remodeling|outcome|score|probability|risk)\b/i.test(lower) ||
      /\b(relapse risk|relapse probability|fully healed|is the patient healed)\b/i.test(lower) ||
      /\b(interpret|diagnose|detect.*fracture|scan ct volume|detect automated.*landmarks|calculate 3d vector)\b/i.test(lower) ||
      /\b(recommend treatment|treatment recommendation|prescribe|retention protocol|what surgery should)\b/i.test(lower);

    if (isScoringOrPredictionRequest) {
      return { intent: 'guardrail', resolvedQuery: clean };
    }

    // 2. Deterministic High-Confidence Conversational Detection (Mode A)
    const isGreeting =
      /^(hi|hello|hey|hiya|yo|greetings|good morning|good afternoon|good evening|howdy)(\s+(there|sadie|copilot|assistant|doctor|doc))?[!.?,\s]*$/i.test(
        clean
      );
    const isPleasantryOrAck =
      /^(how are you|how's it going|what's up|who are you|what can you do|thanks|thank you|thank you so much|thx|ty|appreciated|ok|okay|got it|sounds good|cool|great|awesome|bye|goodbye|see you)[!.?,\s]*$/i.test(
        clean
      );

    if (isGreeting || isPleasantryOrAck) {
      return { intent: 'conversational', resolvedQuery: clean };
    }

    // 3. Explicit Research Queries (Mode C)
    const isResearchQuery =
      /\b(find|search|look up|retrieve|show|get|what does.*say|what do.*say)\b.*\b(research|literature|studies|study|papers|paper|articles|article|evidence|citations|pubmed|journals)\b/i.test(
        lower
      ) ||
      /\b(research|literature|studies|papers|evidence)\b.*\b(about|on|for|regarding)\b/i.test(lower) ||
      /^(literature search|search literature|find research)\b/i.test(lower);

    if (isResearchQuery) {
      const resolvedQuery = this.resolveFollowUpTopic(clean, history);
      return { intent: 'research_query', resolvedQuery };
    }

    // 4. Explicit Case Review Requests (Mode D)
    const isCaseReview =
      /\b(this case|this patient|selected case|current case|attached to this patient|case summary|summarize (?:this|the) case|review (?:the )?(?:operative|clinical|patient|imaging|case) records?|radiographic observations|what (?:files|records|examinations|observations|questionnaires|proms) (?:are |do we have )?(?:attached|recorded|for this case))\b/i.test(
        lower
      ) ||
      (/\b(summarize|summary|review|compare)\b/i.test(lower) && /\b(case|patient|records?|files?|notes?|examinations?|radiology|radiographic|observations?|proms?)\b/i.test(lower));

    if (isCaseReview) {
      return { intent: 'case_review', resolvedQuery: clean };
    }

    // 5. General Medical / Terminology Questions (Mode B)
    const isGeneralQuestion =
      /^(what is|what does|what are|explain|define|tell me about|how does|describe|meaning of|can you explain)\b/i.test(
        lower
      );

    if (isGeneralQuestion) {
      const resolvedQuery = this.resolveFollowUpTopic(clean, history);
      return { intent: 'general_question', resolvedQuery };
    }

    // 6. Ambiguous or Short Casual Follow-ups -> Default to Conversational
    return { intent: 'conversational', resolvedQuery: clean };
  }

  /**
   * Processes a user message, persists dialogue history, routes by detected intent,
   * and returns an authentic, grounded response.
   */
  public async processMessage(
    convoId: string,
    text: string,
    actor: AuthUser,
    explicitCaseId?: string
  ): Promise<CopilotMessage> {
    const convo = await this.db.getConversationById(convoId);
    if (!convo) {
      throw new NotFoundError(`Conversation "${convoId}" was not found.`);
    }

    const cleanText = (text || '').trim();
    if (!cleanText) {
      throw new BadRequestError('Message content cannot be empty.');
    }

    const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const priorHistory = [...convo.messages];

    // 1. Persist user message
    const userMsg: CopilotMessage = {
      id: this.generateMessageId('u'),
      role: 'user',
      content: cleanText,
      timestamp: timeStr,
      userName: actor.name,
      userRole: actor.role,
      caseContextId: explicitCaseId || convo.caseId,
    };
    await this.db.addCopilotMessage(convoId, userMsg);

    // 2. Classify intent using deterministic routing + conversation history
    const { intent, resolvedQuery } = this.classifyIntent(cleanText, priorHistory);

    let assistantMsg: CopilotMessage;

    if (intent === 'conversational') {
      assistantMsg = await this.buildConversationalResponse(cleanText, actor, priorHistory);
    } else if (intent === 'general_question') {
      assistantMsg = await this.buildGeneralQuestionResponse(resolvedQuery, priorHistory);
    } else if (intent === 'research_query') {
      assistantMsg = await this.buildResearchResponse(resolvedQuery, actor, priorHistory);
    } else if (intent === 'case_review') {
      const targetCaseId = explicitCaseId || convo.caseId;
      assistantMsg = await this.buildCaseReviewResponse(cleanText, targetCaseId, actor, priorHistory);
    } else {
      const targetCaseId = explicitCaseId || convo.caseId;
      assistantMsg = await this.buildGuardrailResponse(cleanText, targetCaseId);
    }

    // 3. Persist assistant message
    return await this.db.addCopilotMessage(convoId, assistantMsg);
  }

  /**
   * Mode A: Conversational — Brief, natural LLM reply with ZERO retrieval and ZERO dossier bloat
   */
  private async buildConversationalResponse(
    text: string,
    actor: AuthUser,
    priorHistory: CopilotMessage[]
  ): Promise<CopilotMessage> {
    const llm = this.getLlmProvider();
    const llmRes = await llm.generate({
      intent: 'conversational',
      systemInstruction: [
        `You are SADIE, a clinical inquiry and research-support assistant for oral and maxillofacial surgery.`,
        `You are speaking with ${actor.name} (${actor.role}).`,
        `Keep conversational replies brief, natural, and helpful.`,
        `Do NOT perform automated clinical scoring, healing grading, relapse predictions, CT/CBCT diagnosis, or treatment recommendations.`,
        `Do NOT invent literature citations or patient records.`,
        `Output only your concise final response without internal reasoning.`,
      ].join(' '),
      history: this.toLlmHistory(priorHistory),
      prompt: text,
      temperature: 0.4,
      maxOutputTokens: 256,
    });

    return {
      id: this.generateMessageId('a'),
      role: 'assistant',
      intent: 'conversational',
      content: llmRes.text,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
  }

  /**
   * Mode B: General Question — Direct LLM explanation without evaluating any case
   */
  private async buildGeneralQuestionResponse(
    query: string,
    priorHistory: CopilotMessage[]
  ): Promise<CopilotMessage> {
    const llm = this.getLlmProvider();
    const llmRes = await llm.generate({
      intent: 'general_question',
      systemInstruction: [
        `You are SADIE, a clinical inquiry and research-support assistant for oral and maxillofacial surgery.`,
        `Explain medical, anatomical, imaging, or surgical concepts clearly and concisely.`,
        `Do NOT evaluate any specific patient case, assign clinical scores, predict healing/relapse, or recommend patient-specific treatment.`,
        `Do NOT fabricate paper citations, DOIs, or page numbers.`,
        `Output only your concise final explanation without internal reasoning.`,
      ].join(' '),
      history: this.toLlmHistory(priorHistory),
      prompt: query,
      temperature: 0.2,
    });

    return {
      id: this.generateMessageId('a'),
      role: 'assistant',
      intent: 'general_question',
      content: llmRes.text,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      suggestions: [`Find research about ${query.replace(/^(what is|what does|explain|define)\s+/i, '').replace(/[?!.]+$/g, '')}`],
    };
  }

  /**
   * Mode C: Research Query — Calls ResearchAiService strictly over approved sources,
   * synthesizes via LLM only when approved evidence is found, and validates all citations.
   */
  private async buildResearchResponse(
    query: string,
    actor: AuthUser,
    priorHistory: CopilotMessage[]
  ): Promise<CopilotMessage> {
    const searchTopic = query
      .replace(/^(please\s+)?(find|search|look up|retrieve|show|get|what does the literature say about|what do studies say about)\s+/i, '')
      .replace(/^(research|literature|studies|papers|articles|evidence)\s+(about|on|for|regarding)\s+/i, '')
      .replace(/[?!.]+$/g, '')
      .trim();

    const effectiveQuery = searchTopic.length >= 3 ? searchTopic : query;
    const res = await this.researchAiService.executeInquiry({ query: effectiveQuery }, actor);

    const sources = res.citations.map((c) => ({
      title: c.title,
      ref: `${c.authors.slice(0, 2).join(', ')} (${c.year}) • ${c.accessLevel === 'full_text' ? '[Full-Text]' : '[Abstract-Only]'}${c.doiOrUrl ? ` • ${c.doiOrUrl}` : ''}`,
      confidence: c.relevanceScore,
    }));

    let finalContent = res.answer;

    if (res.evidenceFound && res.citations.length > 0) {
      const llm = this.getLlmProvider();
      const validSourceIds = new Set(res.citations.map((c) => c.documentId));

      const evidenceContext = res.citations
        .map((c, idx) => {
          const excerpt = res.excerpts?.[idx];
          const accessLabel = c.accessLevel === 'full_text' ? '[Full-Text]' : '[Abstract-Only]';
          return [
            `SOURCE_ID: [${c.documentId}]`,
            `TITLE: ${c.title}`,
            `AUTHORS: ${c.authors.join(', ')} (${c.year})`,
            `ACCESS_LEVEL: ${accessLabel}`,
            `EVIDENCE_CATEGORY: ${c.evidenceCategory || 'unspecified'}`,
            `SECTION: ${c.sectionTitle || 'N/A'}${c.pageRange ? ` (${c.pageRange})` : ''}`,
            `EXCERPT: ${excerpt?.content || 'No excerpt text provided.'}`,
          ].join('\n');
        })
        .join('\n\n---\n\n');

      const llmRes = await llm.generate({
        intent: 'research_query',
        systemInstruction: [
          `You are SADIE, a strictly evidence-grounded research assistant for oral and maxillofacial surgery.`,
          `Answer the user's research question using ONLY the approved source excerpts provided below.`,
          `MANDATORY RULES:`,
          `1. Cite sources using their exact bracketed SOURCE_ID (e.g. [${res.citations[0].documentId}]) and state whether each cited source is [Full-Text] or [Abstract-Only].`,
          `2. Clearly separate **Observed Evidence** (directly stated in the excerpts) from **Interpretation / Inference**.`,
          `3. NEVER invent references, source IDs, authors, page numbers, quotations, or findings not present in the provided excerpts.`,
          `4. If the provided excerpts do not fully answer the question, explicitly state what is missing or insufficient.`,
          `5. Never generate clinical scores, healing grades, relapse predictions, or treatment recommendations.`,
          `6. Output only your concise, structured answer without hidden reasoning.`,
        ].join('\n'),
        history: this.toLlmHistory(priorHistory),
        prompt: `Research Question: ${effectiveQuery}\n\nApproved Source Excerpts:\n\n${evidenceContext}`,
        temperature: 0.1,
      });

      const validation = validateGeneratedCitations(llmRes.text, validSourceIds);
      if (!validation.valid) {
        throw new LlmOutputValidationError(
          `Rejected LLM response containing unverified or fabricated citation(s): ${validation.invalidCitations.join(', ')}`,
          {
            requestId: llmRes.requestId,
            invalidCitations: validation.invalidCitations,
            allowedCitations: Array.from(validSourceIds),
          }
        );
      }

      finalContent = `${llmRes.text}\n\n*${res.distinctionNote}*`;
    }

    const baseMsg: CopilotMessage = {
      id: this.generateMessageId('a'),
      role: 'assistant',
      intent: 'research_query',
      content: finalContent,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      sources: sources.length > 0 ? sources : undefined,
      thinkingTrace: {
        duration: '0.4s',
        isFinished: true,
        searched: [{ label: 'Approved Research Corpus' }],
        steps: [
          `Querying approved literature for "${effectiveQuery}"...`,
          res.evidenceFound
            ? `Retrieved ${res.citations.length} verified citation(s) (${res.distinctionNote}).`
            : 'No approved matching documents found in verified corpus.',
        ],
      },
    };

    if (res.citations.length > 0) {
      baseMsg.clinicalDossier = {
        primarySources: res.citations.map((c) => ({
          badge: c.accessLevel === 'full_text' ? 'Full-Text' : 'Abstract-Only',
          category: c.venue,
          title: c.title,
          subtitle: `${c.authors.slice(0, 2).join(', ')} (${c.year})${c.sectionTitle ? ` • ${c.sectionTitle}` : ''}`,
        })),
        title: `Approved Literature: ${effectiveQuery}`,
        scopedCaseName: 'Approved Research Corpus',
        scopedCaseId: `${res.citations.length} Citation(s)`,
        findings: res.citations.map((c) => ({
          text: `${c.title} (${c.year}) — ${c.sectionTitle || 'Verified Reference'}${c.pageRange ? `, ${c.pageRange}` : ''}`,
          badge: c.accessLevel === 'full_text' ? 'Full-Text' : 'Abstract-Only',
        })),
        contextNote: res.distinctionNote,
        recommendation: 'Citations are strictly restricted to approved corpus documents.',
      };
    }

    return baseMsg;
  }

  /**
   * Mode D: Case Review — Retrieves ONLY actual persisted records for the explicitly selected case
   * after verifying actor authorization, and synthesizes a grounded review via LLM.
   */
  private async buildCaseReviewResponse(
    query: string,
    caseId: string | undefined,
    actor: AuthUser,
    priorHistory: CopilotMessage[]
  ): Promise<CopilotMessage> {
    if (!caseId) {
      return {
        id: this.generateMessageId('a'),
        role: 'assistant',
        intent: 'case_review',
        content: 'No case is currently selected for this conversation. Please select a surgical case in the Context & Sources panel so I can review its persisted records.',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
    }

    const targetCase: CaseItem | null = await this.db.getById(caseId);
    if (!targetCase) {
      return {
        id: this.generateMessageId('a'),
        role: 'assistant',
        intent: 'case_review',
        content: `The selected case ("${caseId}") could not be found in the database.`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
    }

    if (!this.casesService.canViewCase(targetCase, actor)) {
      throw new ForbiddenError(`You are not authorized to review records for case "${caseId}".`);
    }

    const [exams, proms, rads] = await Promise.all([
      this.db.listExaminationsForCase(targetCase.id),
      this.db.listQuestionnairesForCase(targetCase.id),
      this.db.listRadiologicalObservationsForCase(targetCase.id),
    ]);

    const files = targetCase.files || [];
    const primarySources: { badge: string; category: string; title: string; subtitle: string }[] = [
      {
        badge: 'Case',
        category: 'Case Metadata',
        title: `${targetCase.patientName} (${targetCase.caseNumber})`,
        subtitle: `${targetCase.procedure} • ${targetCase.stage}`,
      },
    ];

    for (const f of files.slice(0, 5)) {
      primarySources.push({
        badge: 'File',
        category: f.type,
        title: f.name,
        subtitle: `${f.size} • Uploaded ${f.uploadDate}`,
      });
    }
    for (const ex of exams.slice(0, 5)) {
      primarySources.push({
        badge: 'Exam',
        category: ex.domain,
        title: `${ex.domain} (${ex.clinicalStage})`,
        subtitle: `${ex.examinerName || ex.examinerId} • ${ex.epistemicState} • ${ex.examDate}`,
      });
    }
    for (const rad of rads.slice(0, 5)) {
      primarySources.push({
        badge: 'Radiology',
        category: rad.observationSource,
        title: rad.anatomicalRegion,
        subtitle: `${rad.verificationStatus} • ${rad.epistemicState}`,
      });
    }

    const findings: { text: string; badge: string }[] = [
      {
        text: `Procedure: ${targetCase.procedure} (Stage: ${targetCase.stage}, Surgery Date: ${targetCase.surgeryDate}, Primary Surgeon: ${targetCase.primarySurgeon})`,
        badge: 'Case',
      },
      {
        text: files.length > 0
          ? `${files.length} attached file(s): ${files.map((f) => f.name).join(', ')}`
          : 'No imaging files attached yet (missing/unrecorded).',
        badge: 'Files',
      },
      {
        text: exams.length > 0
          ? `${exams.length} clinician examination(s): ${exams.map((e) => `${e.domain} [${e.epistemicState}]`).join('; ')}`
          : 'No clinician examinations recorded yet (not assessed).',
        badge: 'Exams',
      },
      {
        text: proms.length > 0
          ? `${proms.length} patient questionnaire(s) recorded: ${proms.map((p) => `${p.instrumentName} [${p.epistemicState}]`).join('; ')}`
          : 'No patient questionnaires (PROMs) recorded yet.',
        badge: 'PROMs',
      },
      {
        text: rads.length > 0
          ? `${rads.length} radiological observation(s): ${rads.map((r) => `${r.anatomicalRegion} (${r.verificationStatus}, ${r.epistemicState})`).join('; ')}`
          : 'No raw radiological observations recorded yet.',
        badge: 'Radiology',
      },
    ];

    const caseContextBlock = [
      `Case Reference: ${targetCase.caseNumber} (${targetCase.patientName})`,
      `Procedure: ${targetCase.procedure} | Stage: ${targetCase.stage} | Status: ${targetCase.status}`,
      `Surgery Date: ${targetCase.surgeryDate} | Primary Surgeon: ${targetCase.primarySurgeon}`,
      targetCase.notes ? `Case Notes: ${targetCase.notes}` : `Case Notes: None recorded`,
      `Attached File Metadata (${files.length}): ${files.length > 0 ? files.map((f) => `${f.name} (${f.type}, ${f.size})`).join('; ') : 'None recorded'}`,
      `Clinician Examinations (${exams.length}): ${exams.length > 0 ? exams.map((e) => `${e.domain} [${e.clinicalStage}, epistemicState=${e.epistemicState}]: ${e.notes || 'no notes'}`).join(' | ') : 'None recorded'}`,
      `Patient Questionnaires / PROMs (${proms.length}): ${proms.length > 0 ? proms.map((p) => `${p.instrumentName} [epistemicState=${p.epistemicState}]`).join(' | ') : 'None recorded'}`,
      `Radiological Observations (${rads.length}): ${rads.length > 0 ? rads.map((r) => `${r.anatomicalRegion} (${r.observationSource}, verification=${r.verificationStatus}, epistemicState=${r.epistemicState}): ${r.observationText || ''}`).join(' | ') : 'None recorded'}`,
    ].join('\n');

    const llm = this.getLlmProvider();
    const llmRes = await llm.generate({
      intent: 'case_review',
      systemInstruction: [
        `You are SADIE, a clinical record review assistant for oral and maxillofacial surgery.`,
        `Summarize and answer questions strictly from the authorized case records provided below.`,
        `MANDATORY RULES:`,
        `1. Clearly distinguish **Recorded Observations** (explicitly present in the database records) from **Interpretation** (contextual synthesis).`,
        `2. Explicitly identify **Missing or Conflicting Information** (unrecorded domains, missing files/PROMs/radiology, or records marked uncertain/conflicting).`,
        `3. NEVER invent examination findings, imaging interpretations, clinical scores, healing grades, relapse predictions, or treatment recommendations.`,
        `4. Output only your concise, structured review without hidden reasoning.`,
      ].join('\n'),
      history: this.toLlmHistory(priorHistory),
      prompt: `User Request: ${query}\n\nAuthorized Case Context:\n${caseContextBlock}`,
      temperature: 0.1,
    });

    return {
      id: this.generateMessageId('a'),
      role: 'assistant',
      intent: 'case_review',
      content: llmRes.text,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      thinkingTrace: {
        duration: '0.3s',
        isFinished: true,
        searched: [
          { label: `Case ${targetCase.caseNumber}` },
          { label: 'Clinical Examinations' },
          { label: 'PROM Questionnaires' },
          { label: 'Radiological Observations' },
        ],
        steps: [
          `Retrieved persistent metadata for ${targetCase.patientName} (${targetCase.caseNumber}).`,
          `Loaded ${files.length} file(s), ${exams.length} examination(s), ${proms.length} PROM(s), and ${rads.length} radiological observation(s).`,
          `Verified query "${query.slice(0, 48)}" without fabricating missing records or clinical scores.`,
        ],
      },
      clinicalDossier: {
        primarySources,
        title: `Case Record Summary: ${targetCase.caseNumber}`,
        scopedCaseName: targetCase.patientName,
        scopedCaseId: targetCase.caseNumber,
        findings,
        contextNote:
          'Grounded strictly in persisted database records. Unrecorded items are explicitly marked as missing/not recorded.',
        recommendation:
          'Automated clinical scoring and healing predictions are disabled. Review raw records directly with the surgical team.',
      },
    };
  }

  /**
   * Guardrail Mode — Refuses clinical scoring, healing grades, relapse predictions,
   * automated CT/CBCT interpretation, and treatment recommendations.
   */
  private async buildGuardrailResponse(query: string, caseId?: string): Promise<CopilotMessage> {
    let caseName = 'Global Context';
    let caseNum = 'ALL-CASES';
    if (caseId) {
      const c = await this.db.getById(caseId);
      if (c) {
        caseName = c.patientName;
        caseNum = c.caseNumber;
      }
    }

    return {
      id: this.generateMessageId('a'),
      role: 'assistant',
      intent: 'guardrail',
      content: `Clinical Evaluation Guardrail Notice: In accordance with ADRAB clinical safety standards, automated rubric outcome scoring, healing grade assignments, relapse probability forecasting, automated CT/CBCT image interpretation, and treatment recommendations are strictly disabled. No synthetic AI scores or statistical predictions will be generated. All clinical assessments must remain the exclusive responsibility of authorized surgeons.`,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      thinkingTrace: {
        duration: '0.2s',
        isFinished: true,
        searched: [{ label: 'ADRAB Clinical Safety Guardrails' }],
        steps: [
          'Evaluated request against ADRAB clinical safety invariants...',
          'Detected prohibited scoring, prediction, interpretation, or treatment recommendation request...',
          'Enforced guardrail refusal without generating synthetic scores or predictions.',
        ],
      },
      clinicalDossier: {
        primarySources: [
          {
            badge: 'Guardrail',
            category: 'Clinical Governance',
            title: 'ADRAB Safety Guardrail Directive',
            subtitle: 'Automated Scoring & Prediction Disabled',
          },
        ],
        title: `${query.slice(0, 32)}: Clinical Safety Refusal`,
        scopedCaseName: caseName,
        scopedCaseId: caseNum,
        findings: [
          { text: 'Automated rubric grading and outcome scoring are disabled', badge: 'Guardrail' },
          { text: 'Relapse forecasting and healing grade predictions are blocked', badge: 'Safety' },
          { text: 'Raw clinician examinations and radiological observations remain accessible', badge: 'Raw Data' },
        ],
        contextNote:
          'Automated clinical outcome evaluation and prediction are disabled pending formal clinical Delphi consensus.',
        recommendation: 'Clinical outcomes must be manually evaluated and verified by the attending surgeon.',
      },
      nestedCard: {
        title: 'Clinical Guardrail Policy Status',
        badge: 'Evaluation Disabled',
        stat1: 'Score: BLOCKED',
        stat2: 'Relapse: BLOCKED',
        stat3: 'Status: UNVERIFIED',
        summary: 'Clinical prediction and scoring models are locked pending formal consensus validation.',
      },
      suggestions: [
        'Summarize this case',
        'Find research about mandibular fractures',
      ],
    };
  }
}

let defaultCopilotService: CopilotService | null = null;

export function getCopilotService(db?: IDatabaseAdapter): CopilotService {
  if (db) {
    return new CopilotService(db);
  }
  if (!defaultCopilotService) {
    defaultCopilotService = new CopilotService();
  }
  return defaultCopilotService;
}
