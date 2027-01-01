import React, { useState } from 'react';
import {
  Stethoscope,
  ClipboardList,
  Scan,
  Plus,
  CheckCircle2,
  XCircle,
  Edit3,
  AlertCircle,
  Clock,
  UserCheck
} from 'lucide-react';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import {
  CaseFile,
  ClinicalExaminationRecord,
  PatientQuestionnaireRecord,
  RadiologicalObservationRecord,
  EpistemicState,
  RadiologySource,
  RadiologyMethod,
  VerificationStatus,
  QuestionnaireItemResponse
} from '../../types';
import { api } from '../../services/api';
import { useToast } from '../ui/Toast';

const EPISTEMIC_STATES: { value: EpistemicState; label: string; style: string }[] = [
  { value: 'observed', label: 'Observed', style: 'bg-status-completed/10 text-status-completed border-status-completed/30' },
  { value: 'missing', label: 'Missing', style: 'bg-status-failed/10 text-status-failed border-status-failed/30' },
  { value: 'not_assessed', label: 'Not Assessed', style: 'bg-elevated text-secondary border-border-hairline' },
  { value: 'not_applicable', label: 'Not Applicable', style: 'bg-elevated text-muted border-border-hairline' },
  { value: 'uncertain', label: 'Uncertain', style: 'bg-status-pending/10 text-status-pending border-status-pending/30' },
  { value: 'conflicting', label: 'Conflicting', style: 'bg-status-failed/10 text-status-failed border-status-failed/30' },
];

const RADIOLOGY_SOURCES: RadiologySource[] = [
  'CBCT',
  'CT 3D',
  'Cephalogram',
  'Panoramic',
  'Intraoral Scan',
  'MRI',
  'Standard X-ray',
];

const RADIOLOGY_METHODS: { value: RadiologyMethod; label: string }[] = [
  { value: 'manual_caliper', label: 'Manual Caliper' },
  { value: '3d_multiplanar_reconstruction', label: '3D Multiplanar Reconstruction' },
  { value: 'volumetric_segmentation', label: 'Volumetric Segmentation' },
  { value: 'visual_inspection', label: 'Visual Inspection' },
];

const VERIFICATION_BADGES: Record<VerificationStatus, { label: string; style: string }> = {
  pending_review: { label: 'Pending Review', style: 'bg-status-pending/10 text-status-pending border-status-pending/30' },
  verified: { label: 'Verified', style: 'bg-status-completed/10 text-status-completed border-status-completed/30' },
  refuted: { label: 'Refuted', style: 'bg-status-failed/10 text-status-failed border-status-failed/30' },
  amended: { label: 'Amended', style: 'bg-accent/10 text-accent border-accent/30' },
};

const EpistemicBadge: React.FC<{ state: EpistemicState }> = ({ state }) => {
  const cfg = EPISTEMIC_STATES.find((s) => s.value === state) || EPISTEMIC_STATES[0];
  return (
    <span className={`text-[11px] font-medium px-2 py-0.5 rounded-pill border ${cfg.style}`}>
      {cfg.label}
    </span>
  );
};

interface ClinicalRecordsPanelProps {
  caseId: string;
  files: CaseFile[];
  examinations: ClinicalExaminationRecord[];
  questionnaires: PatientQuestionnaireRecord[];
  radiologyObservations: RadiologicalObservationRecord[];
  isLoadingRecords: boolean;
  recordsError: string | null;
  onExaminationAdded: (rec: ClinicalExaminationRecord) => void;
  onQuestionnaireAdded: (rec: PatientQuestionnaireRecord) => void;
  onRadiologyObservationAdded: (rec: RadiologicalObservationRecord) => void;
  onRadiologyObservationUpdated: (rec: RadiologicalObservationRecord) => void;
}

export const ClinicalRecordsPanel: React.FC<ClinicalRecordsPanelProps> = ({
  caseId,
  files,
  examinations,
  questionnaires,
  radiologyObservations,
  isLoadingRecords,
  recordsError,
  onExaminationAdded,
  onQuestionnaireAdded,
  onRadiologyObservationAdded,
  onRadiologyObservationUpdated,
}) => {
  const { toast } = useToast();
  const [subSection, setSubSection] = useState<'examinations' | 'questionnaires' | 'radiology'>('examinations');

  // Examination Modal State
  const [isExamModalOpen, setIsExamModalOpen] = useState(false);
  const [examDomain, setExamDomain] = useState('Skeletal Stability');
  const [examStage, setExamStage] = useState('Post-op Week 6');
  const [examDate, setExamDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [examEpistemic, setExamEpistemic] = useState<EpistemicState>('observed');
  const [examStateReason, setExamStateReason] = useState('');
  const [examNotes, setExamNotes] = useState('');
  const [isSavingExam, setIsSavingExam] = useState(false);

  // Questionnaire Modal State
  const [isPromModalOpen, setIsPromModalOpen] = useState(false);
  const [promInstrument, setPromInstrument] = useState('FACE-Q Craniofacial');
  const [promVersion, setPromVersion] = useState('1.0');
  const [promRespondent, setPromRespondent] = useState<'patient' | 'proxy' | 'parent'>('patient');
  const [promDate, setPromDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [promEpistemic, setPromEpistemic] = useState<EpistemicState>('observed');
  const [promItemCode, setPromItemCode] = useState('Q1_PAIN');
  const [promQuestion, setPromQuestion] = useState('Postoperative facial discomfort or functional limitation');
  const [promRawValue, setPromRawValue] = useState('2');
  const [promItemEpistemic, setPromItemEpistemic] = useState<EpistemicState>('observed');
  const [promItemNotes, setPromItemNotes] = useState('');
  const [isSavingProm, setIsSavingProm] = useState(false);

  // Radiological Observation Modal State
  const [isRadModalOpen, setIsRadModalOpen] = useState(false);
  const [radRegion, setRadRegion] = useState('');
  const [radSource, setRadSource] = useState<RadiologySource>('CBCT');
  const [radMethod, setRadMethod] = useState<RadiologyMethod>('manual_caliper');
  const [radFileId, setRadFileId] = useState('');
  const [radValue, setRadValue] = useState('');
  const [radUnit, setRadUnit] = useState('mm');
  const [radEpistemic, setRadEpistemic] = useState<EpistemicState>('observed');
  const [radEpistemicNotes, setRadEpistemicNotes] = useState('');
  const [radText, setRadText] = useState('');
  const [isSavingRad, setIsSavingRad] = useState(false);

  // Radiological Verification / Amendment Modal State
  const [verifyTarget, setVerifyTarget] = useState<RadiologicalObservationRecord | null>(null);
  const [verifyStatus, setVerifyStatus] = useState<VerificationStatus>('verified');
  const [amendedText, setAmendedText] = useState('');
  const [isVerifying, setIsVerifying] = useState(false);

  const handleSaveExamination = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!examDomain.trim() || !examStage.trim()) {
      toast({ type: 'error', title: 'Validation Error', message: 'Domain and Clinical Stage are required.' });
      return;
    }

    setIsSavingExam(true);
    try {
      const created = await api.recordExamination(caseId, {
        domain: examDomain.trim(),
        clinicalStage: examStage.trim(),
        examDate: examDate || undefined,
        epistemicState: examEpistemic,
        stateReason: examStateReason.trim() || undefined,
        notes: examNotes.trim() || undefined,
      });
      onExaminationAdded(created);
      toast({ type: 'success', title: 'Examination Recorded', message: `Saved ${created.domain} examination.` });
      setIsExamModalOpen(false);
      setExamNotes('');
      setExamStateReason('');
    } catch (err: any) {
      toast({ type: 'error', title: 'Failed to Record Examination', message: err?.message || 'API error occurred.' });
    } finally {
      setIsSavingExam(false);
    }
  };

  const handleSaveQuestionnaire = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promInstrument.trim() || !promItemCode.trim()) {
      toast({ type: 'error', title: 'Validation Error', message: 'Instrument name and item code are required.' });
      return;
    }

    setIsSavingProm(true);
    try {
      const parsedVal = promRawValue.trim();
      const numericVal = Number(parsedVal);
      const itemResponse: QuestionnaireItemResponse = {
        itemCode: promItemCode.trim(),
        question: promQuestion.trim() || promItemCode.trim(),
        rawValue: parsedVal !== '' && !isNaN(numericVal) ? numericVal : parsedVal || undefined,
        epistemicState: promItemEpistemic,
        notes: promItemNotes.trim() || undefined,
      };

      const created = await api.recordQuestionnaire(caseId, {
        instrumentName: promInstrument.trim(),
        instrumentVersion: promVersion.trim() || '1.0',
        respondentType: promRespondent,
        completionDate: promDate || undefined,
        epistemicState: promEpistemic,
        responses: [itemResponse],
      });
      onQuestionnaireAdded(created);
      toast({ type: 'success', title: 'PROM Recorded', message: `Saved ${created.instrumentName} response.` });
      setIsPromModalOpen(false);
      setPromItemNotes('');
    } catch (err: any) {
      toast({ type: 'error', title: 'Failed to Record PROM', message: err?.message || 'API error occurred.' });
    } finally {
      setIsSavingProm(false);
    }
  };

  const handleSaveRadiologyObservation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!radRegion.trim() || !radText.trim()) {
      toast({ type: 'error', title: 'Validation Error', message: 'Anatomical region and raw observation text are required.' });
      return;
    }

    const parsedNum = radValue.trim() !== '' ? Number(radValue.trim()) : undefined;
    if (radValue.trim() !== '' && isNaN(parsedNum!)) {
      toast({ type: 'error', title: 'Validation Error', message: 'Measurement value must be numeric.' });
      return;
    }

    setIsSavingRad(true);
    try {
      const created = await api.recordRadiologyObservation(caseId, {
        anatomicalRegion: radRegion.trim(),
        observationText: radText.trim(),
        observationSource: radSource,
        observationMethod: radMethod,
        imagingFileId: radFileId || undefined,
        measurementValue: parsedNum,
        measurementUnit: parsedNum !== undefined ? (radUnit.trim() || 'mm') : undefined,
        epistemicState: radEpistemic,
        epistemicNotes: radEpistemicNotes.trim() || undefined,
      });
      onRadiologyObservationAdded(created);
      toast({ type: 'success', title: 'Observation Logged', message: `Saved raw observation for ${created.anatomicalRegion}.` });
      setIsRadModalOpen(false);
      setRadRegion('');
      setRadText('');
      setRadValue('');
      setRadEpistemicNotes('');
    } catch (err: any) {
      toast({ type: 'error', title: 'Failed to Record Observation', message: err?.message || 'API error occurred.' });
    } finally {
      setIsSavingRad(false);
    }
  };

  const openVerificationModal = (obs: RadiologicalObservationRecord, status: VerificationStatus) => {
    setVerifyTarget(obs);
    setVerifyStatus(status);
    setAmendedText(obs.observationText);
  };

  const handleConfirmVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyTarget) return;
    if (verifyStatus === 'amended' && !amendedText.trim()) {
      toast({ type: 'error', title: 'Validation Error', message: 'Amended observation text cannot be empty.' });
      return;
    }

    setIsVerifying(true);
    try {
      const updated = await api.verifyRadiologyObservation(
        caseId,
        verifyTarget.id,
        verifyStatus,
        verifyStatus === 'amended' ? amendedText.trim() : undefined
      );
      onRadiologyObservationUpdated(updated);
      toast({
        type: 'success',
        title: `Observation ${verifyStatus.charAt(0).toUpperCase() + verifyStatus.slice(1)}`,
        message: `Updated verification status for ${updated.anatomicalRegion}.`,
      });
      setVerifyTarget(null);
    } catch (err: any) {
      toast({ type: 'error', title: 'Verification Failed', message: err?.message || 'Permission or network error.' });
    } finally {
      setIsVerifying(false);
    }
  };

  return (
    <div className="space-y-4 animate-fade-up">
      {/* Sub-navigation Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-4 rounded-xl bg-surface/60 border border-border-hairline">
        <div>
          <h3 className="font-serif text-lg font-medium text-primary">
            Raw Clinical & Postoperative Records
          </h3>
          <p className="text-xs text-muted">
            Attributable examinations, patient-reported outcomes, and raw radiological observations with epistemic state tracking.
          </p>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => setSubSection('examinations')}
            className={`px-3 py-1.5 text-xs rounded-pill transition-all font-medium flex items-center gap-1.5 ${
              subSection === 'examinations'
                ? 'bg-btn-primary-bg text-btn-primary-text shadow-sm'
                : 'bg-elevated text-secondary hover:text-primary border border-border-hairline'
            }`}
          >
            <Stethoscope className="w-3.5 h-3.5" />
            Examinations ({examinations.length})
          </button>
          <button
            type="button"
            onClick={() => setSubSection('questionnaires')}
            className={`px-3 py-1.5 text-xs rounded-pill transition-all font-medium flex items-center gap-1.5 ${
              subSection === 'questionnaires'
                ? 'bg-btn-primary-bg text-btn-primary-text shadow-sm'
                : 'bg-elevated text-secondary hover:text-primary border border-border-hairline'
            }`}
          >
            <ClipboardList className="w-3.5 h-3.5" />
            PROMs ({questionnaires.length})
          </button>
          <button
            type="button"
            onClick={() => setSubSection('radiology')}
            className={`px-3 py-1.5 text-xs rounded-pill transition-all font-medium flex items-center gap-1.5 ${
              subSection === 'radiology'
                ? 'bg-btn-primary-bg text-btn-primary-text shadow-sm'
                : 'bg-elevated text-secondary hover:text-primary border border-border-hairline'
            }`}
          >
            <Scan className="w-3.5 h-3.5" />
            Radiology Observations ({radiologyObservations.length})
          </button>
        </div>
      </div>

      {recordsError && (
        <div className="p-4 rounded-xl bg-status-failed/10 border border-status-failed/30 flex items-center gap-3 text-xs text-status-failed">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{recordsError}</span>
        </div>
      )}

      {isLoadingRecords ? (
        <Card className="p-8 text-center text-xs text-muted bg-surface border border-border-hairline">
          Loading clinical records from database...
        </Card>
      ) : (
        <>
          {/* SECTION 1: CLINICIAN EXAMINATIONS */}
          {subSection === 'examinations' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-secondary">
                  Clinician-Entered Examination Notes
                </span>
                <Button size="sm" onClick={() => setIsExamModalOpen(true)}>
                  <Plus className="w-3.5 h-3.5 mr-1.5" />
                  Record Examination
                </Button>
              </div>

              {examinations.length === 0 ? (
                <Card className="p-10 text-center text-secondary text-sm bg-surface border border-border-hairline">
                  No clinician examination notes recorded for this case yet.
                </Card>
              ) : (
                examinations.map((ex) => (
                  <Card key={ex.id} className="p-5 space-y-3 bg-surface border border-border-hairline shadow-card">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <h4 className="font-medium text-sm text-primary">{ex.domain}</h4>
                          <span className="text-xs font-mono px-2 py-0.5 rounded bg-elevated border border-border-hairline text-secondary">
                            {ex.clinicalStage}
                          </span>
                        </div>
                        <p className="text-[11px] text-muted mt-1 flex items-center gap-2">
                          <UserCheck className="w-3 h-3" />
                          <span>{ex.examinerName || ex.examinerId} ({ex.examinerRole || 'Clinician'})</span>
                          <span>•</span>
                          <Clock className="w-3 h-3" />
                          <span>Exam Date: {ex.examDate}</span>
                        </p>
                      </div>
                      <EpistemicBadge state={ex.epistemicState} />
                    </div>

                    {ex.notes && (
                      <p className="text-xs text-secondary leading-relaxed whitespace-pre-wrap">{ex.notes}</p>
                    )}

                    {ex.stateReason && (
                      <div className="text-[11px] text-muted bg-base p-2.5 rounded-lg border border-border-hairline">
                        <strong className="text-secondary">State Context:</strong> {ex.stateReason}
                      </div>
                    )}

                    <div className="pt-2 border-t border-border-hairline text-[10px] text-muted font-mono flex items-center justify-between">
                      <span>Record ID: {ex.id}</span>
                      <span>Logged: {new Date(ex.createdAt).toLocaleString()}</span>
                    </div>
                  </Card>
                ))
              )}
            </div>
          )}

          {/* SECTION 2: PATIENT QUESTIONNAIRES (PROMs) */}
          {subSection === 'questionnaires' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-secondary">
                  Patient-Reported Outcome Measures (Raw Item Responses)
                </span>
                <Button size="sm" onClick={() => setIsPromModalOpen(true)}>
                  <Plus className="w-3.5 h-3.5 mr-1.5" />
                  Record PROM
                </Button>
              </div>

              {questionnaires.length === 0 ? (
                <Card className="p-10 text-center text-secondary text-sm bg-surface border border-border-hairline">
                  No patient questionnaires recorded for this case yet.
                </Card>
              ) : (
                questionnaires.map((q) => (
                  <Card key={q.id} className="p-5 space-y-3 bg-surface border border-border-hairline shadow-card">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <h4 className="font-medium text-sm text-primary">{q.instrumentName}</h4>
                          <span className="text-xs font-mono px-2 py-0.5 rounded bg-elevated border border-border-hairline text-secondary">
                            v{q.instrumentVersion}
                          </span>
                          <span className="text-[11px] capitalize text-muted">
                            ({q.respondentType} respondent)
                          </span>
                        </div>
                        <p className="text-[11px] text-muted mt-1">
                          Completion Date: {q.completionDate} • Recorded by: {q.recordedBy}
                        </p>
                      </div>
                      <EpistemicBadge state={q.epistemicState} />
                    </div>

                    <div className="space-y-2">
                      {q.responses.map((item, idx) => (
                        <div key={idx} className="p-3 rounded-lg bg-base border border-border-hairline text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div>
                            <span className="font-mono text-[11px] text-accent mr-2">{item.itemCode}</span>
                            <span className="text-primary">{item.question}</span>
                            {item.notes && <p className="text-[11px] text-muted mt-1">{item.notes}</p>}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {item.rawValue !== undefined && (
                              <span className="font-mono text-xs px-2 py-0.5 rounded bg-surface border border-border-hairline text-primary">
                                {String(item.rawValue)}
                              </span>
                            )}
                            <EpistemicBadge state={item.epistemicState} />
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="pt-2 border-t border-border-hairline text-[10px] text-muted font-mono flex items-center justify-between">
                      <span>Record ID: {q.id}</span>
                      <span>Logged: {new Date(q.createdAt).toLocaleString()}</span>
                    </div>
                  </Card>
                ))
              )}
            </div>
          )}

          {/* SECTION 3: RADIOLOGICAL OBSERVATIONS */}
          {subSection === 'radiology' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-secondary">
                  Raw Radiological Observations (Non-Diagnostic Provenance Only)
                </span>
                <Button size="sm" onClick={() => setIsRadModalOpen(true)}>
                  <Plus className="w-3.5 h-3.5 mr-1.5" />
                  Record Observation
                </Button>
              </div>

              {radiologyObservations.length === 0 ? (
                <Card className="p-10 text-center text-secondary text-sm bg-surface border border-border-hairline">
                  No raw radiological observations logged for this case yet.
                </Card>
              ) : (
                radiologyObservations.map((obs) => {
                  const vBadge = VERIFICATION_BADGES[obs.verificationStatus] || VERIFICATION_BADGES.pending_review;
                  return (
                    <Card key={obs.id} className="p-5 space-y-3 bg-surface border border-border-hairline shadow-card">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <h4 className="font-medium text-sm text-primary">{obs.anatomicalRegion}</h4>
                            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-elevated border border-border-hairline text-secondary">
                              {obs.observationSource}
                            </span>
                            <span className="text-[11px] text-muted">
                              via {obs.observationMethod.replace(/_/g, ' ')}
                            </span>
                          </div>
                          <p className="text-[11px] text-muted mt-1">
                            Recorded by: {obs.recordedBy} • {new Date(obs.createdAt).toLocaleString()}
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <EpistemicBadge state={obs.epistemicState} />
                          <span className={`text-[11px] font-medium px-2 py-0.5 rounded-pill border ${vBadge.style}`}>
                            {vBadge.label}
                          </span>
                        </div>
                      </div>

                      <p className="text-xs text-secondary leading-relaxed">{obs.observationText}</p>

                      {(obs.measurementValue !== undefined || obs.epistemicNotes) && (
                        <div className="p-2.5 rounded-lg bg-base border border-border-hairline flex flex-wrap items-center gap-4 text-xs">
                          {obs.measurementValue !== undefined && (
                            <span>
                              <strong className="text-muted mr-1">Measurement:</strong>
                              <span className="font-mono text-primary">
                                {obs.measurementValue} {obs.measurementUnit || ''}
                              </span>
                            </span>
                          )}
                          {obs.epistemicNotes && (
                            <span className="text-secondary">
                              <strong className="text-muted mr-1">Notes:</strong>
                              {obs.epistemicNotes}
                            </span>
                          )}
                        </div>
                      )}

                      <div className="pt-2 border-t border-border-hairline flex flex-wrap items-center justify-between gap-2">
                        <div className="text-[10px] text-muted font-mono">
                          {obs.reviewerId ? (
                            <span>
                              Reviewed by {obs.reviewerId} ({obs.reviewerRole}) • {obs.reviewTimestamp ? new Date(obs.reviewTimestamp).toLocaleString() : ''}
                            </span>
                          ) : (
                            <span>Awaiting clinician/radiologist verification</span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openVerificationModal(obs, 'verified')}
                          >
                            <CheckCircle2 className="w-3 h-3 mr-1 text-status-completed" />
                            Verify
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openVerificationModal(obs, 'amended')}
                          >
                            <Edit3 className="w-3 h-3 mr-1" />
                            Amend
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openVerificationModal(obs, 'refuted')}
                          >
                            <XCircle className="w-3 h-3 mr-1 text-status-failed" />
                            Refute
                          </Button>
                        </div>
                      </div>
                    </Card>
                  );
                })
              )}
            </div>
          )}
        </>
      )}

      {/* MODAL: RECORD EXAMINATION */}
      <Modal
        isOpen={isExamModalOpen}
        onClose={() => setIsExamModalOpen(false)}
        title="Record Clinician Examination"
        maxWidth="lg"
      >
        <form onSubmit={handleSaveExamination} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-secondary mb-1">Clinical Domain *</label>
              <input
                type="text"
                required
                value={examDomain}
                onChange={(e) => setExamDomain(e.target.value)}
                placeholder="e.g. Skeletal Stability"
                className="w-full px-3 py-2 text-xs bg-base border border-border-hairline rounded-lg text-primary"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-secondary mb-1">Clinical Stage *</label>
              <input
                type="text"
                required
                value={examStage}
                onChange={(e) => setExamStage(e.target.value)}
                placeholder="e.g. Post-op Week 6"
                className="w-full px-3 py-2 text-xs bg-base border border-border-hairline rounded-lg text-primary"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-secondary mb-1">Examination Date</label>
              <input
                type="date"
                value={examDate}
                onChange={(e) => setExamDate(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-base border border-border-hairline rounded-lg text-primary"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-secondary mb-1">Epistemic State *</label>
              <select
                value={examEpistemic}
                onChange={(e) => setExamEpistemic(e.target.value as EpistemicState)}
                className="w-full px-3 py-2 text-xs bg-base border border-border-hairline rounded-lg text-primary"
              >
                {EPISTEMIC_STATES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-secondary mb-1">State Reason / Context</label>
            <input
              type="text"
              value={examStateReason}
              onChange={(e) => setExamStateReason(e.target.value)}
              placeholder="Optional explanation if uncertain, missing, or conflicting"
              className="w-full px-3 py-2 text-xs bg-base border border-border-hairline rounded-lg text-primary"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-secondary mb-1">Clinical Examination Notes</label>
            <textarea
              rows={3}
              value={examNotes}
              onChange={(e) => setExamNotes(e.target.value)}
              placeholder="Raw observational findings..."
              className="w-full px-3 py-2 text-xs bg-base border border-border-hairline rounded-lg text-primary"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setIsExamModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSavingExam}>
              {isSavingExam ? 'Saving...' : 'Save Examination'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* MODAL: RECORD PROM QUESTIONNAIRE */}
      <Modal
        isOpen={isPromModalOpen}
        onClose={() => setIsPromModalOpen(false)}
        title="Record Patient Questionnaire (PROM)"
        maxWidth="lg"
      >
        <form onSubmit={handleSaveQuestionnaire} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-secondary mb-1">Instrument Name *</label>
              <input
                type="text"
                required
                value={promInstrument}
                onChange={(e) => setPromInstrument(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-base border border-border-hairline rounded-lg text-primary"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-secondary mb-1">Version</label>
              <input
                type="text"
                value={promVersion}
                onChange={(e) => setPromVersion(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-base border border-border-hairline rounded-lg text-primary"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-secondary mb-1">Respondent</label>
              <select
                value={promRespondent}
                onChange={(e) => setPromRespondent(e.target.value as 'patient' | 'proxy' | 'parent')}
                className="w-full px-3 py-2 text-xs bg-base border border-border-hairline rounded-lg text-primary"
              >
                <option value="patient">Patient</option>
                <option value="proxy">Proxy</option>
                <option value="parent">Parent</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-secondary mb-1">Completion Date</label>
              <input
                type="date"
                value={promDate}
                onChange={(e) => setPromDate(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-base border border-border-hairline rounded-lg text-primary"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-secondary mb-1">Overall Epistemic State</label>
              <select
                value={promEpistemic}
                onChange={(e) => setPromEpistemic(e.target.value as EpistemicState)}
                className="w-full px-3 py-2 text-xs bg-base border border-border-hairline rounded-lg text-primary"
              >
                {EPISTEMIC_STATES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="p-3 rounded-lg bg-base border border-border-hairline space-y-3">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted block">
              Questionnaire Item Response
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-secondary mb-1">Item Code *</label>
                <input
                  type="text"
                  required
                  value={promItemCode}
                  onChange={(e) => setPromItemCode(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-surface border border-border-hairline rounded-lg text-primary"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-secondary mb-1">Raw Value</label>
                <input
                  type="text"
                  value={promRawValue}
                  onChange={(e) => setPromRawValue(e.target.value)}
                  placeholder="Raw response value"
                  className="w-full px-3 py-2 text-xs bg-surface border border-border-hairline rounded-lg text-primary"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-secondary mb-1">Question Text</label>
              <input
                type="text"
                value={promQuestion}
                onChange={(e) => setPromQuestion(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-surface border border-border-hairline rounded-lg text-primary"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-secondary mb-1">Item Epistemic State</label>
                <select
                  value={promItemEpistemic}
                  onChange={(e) => setPromItemEpistemic(e.target.value as EpistemicState)}
                  className="w-full px-3 py-2 text-xs bg-surface border border-border-hairline rounded-lg text-primary"
                >
                  {EPISTEMIC_STATES.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-secondary mb-1">Item Notes</label>
                <input
                  type="text"
                  value={promItemNotes}
                  onChange={(e) => setPromItemNotes(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-surface border border-border-hairline rounded-lg text-primary"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setIsPromModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSavingProm}>
              {isSavingProm ? 'Saving...' : 'Save Questionnaire'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* MODAL: RECORD RADIOLOGICAL OBSERVATION */}
      <Modal
        isOpen={isRadModalOpen}
        onClose={() => setIsRadModalOpen(false)}
        title="Record Raw Radiological Observation"
        maxWidth="lg"
      >
        <form onSubmit={handleSaveRadiologyObservation} className="space-y-4">
          <div className="p-2.5 rounded-lg bg-elevated border border-border-hairline text-[11px] text-secondary">
            Raw anatomical observations and caliper measurements only. Do not enter automated scores, healing grades, or diagnostic conclusions.
          </div>

          <div>
            <label className="block text-xs font-medium text-secondary mb-1">Anatomical Region *</label>
            <input
              type="text"
              required
              value={radRegion}
              onChange={(e) => setRadRegion(e.target.value)}
              placeholder="e.g. Right Condylar Process"
              className="w-full px-3 py-2 text-xs bg-base border border-border-hairline rounded-lg text-primary"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-secondary mb-1">Imaging Source *</label>
              <select
                value={radSource}
                onChange={(e) => setRadSource(e.target.value as RadiologySource)}
                className="w-full px-3 py-2 text-xs bg-base border border-border-hairline rounded-lg text-primary"
              >
                {RADIOLOGY_SOURCES.map((src) => (
                  <option key={src} value={src}>
                    {src}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-secondary mb-1">Measurement Method *</label>
              <select
                value={radMethod}
                onChange={(e) => setRadMethod(e.target.value as RadiologyMethod)}
                className="w-full px-3 py-2 text-xs bg-base border border-border-hairline rounded-lg text-primary"
              >
                {RADIOLOGY_METHODS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-secondary mb-1">Numeric Value</label>
              <input
                type="number"
                step="any"
                value={radValue}
                onChange={(e) => setRadValue(e.target.value)}
                placeholder="Optional"
                className="w-full px-3 py-2 text-xs bg-base border border-border-hairline rounded-lg text-primary"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-secondary mb-1">Unit</label>
              <input
                type="text"
                value={radUnit}
                onChange={(e) => setRadUnit(e.target.value)}
                placeholder="mm / deg"
                className="w-full px-3 py-2 text-xs bg-base border border-border-hairline rounded-lg text-primary"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-secondary mb-1">Epistemic State *</label>
              <select
                value={radEpistemic}
                onChange={(e) => setRadEpistemic(e.target.value as EpistemicState)}
                className="w-full px-3 py-2 text-xs bg-base border border-border-hairline rounded-lg text-primary"
              >
                {EPISTEMIC_STATES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {files.length > 0 && (
            <div>
              <label className="block text-xs font-medium text-secondary mb-1">Linked Imaging File (Optional)</label>
              <select
                value={radFileId}
                onChange={(e) => setRadFileId(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-base border border-border-hairline rounded-lg text-primary"
              >
                <option value="">None selected</option>
                {files.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name} ({f.type})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-secondary mb-1">Raw Observation Text *</label>
            <textarea
              rows={3}
              required
              value={radText}
              onChange={(e) => setRadText(e.target.value)}
              placeholder="Describe the raw radiographic finding..."
              className="w-full px-3 py-2 text-xs bg-base border border-border-hairline rounded-lg text-primary"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-secondary mb-1">Epistemic Context / Artifact Notes</label>
            <input
              type="text"
              value={radEpistemicNotes}
              onChange={(e) => setRadEpistemicNotes(e.target.value)}
              placeholder="Optional note on beam hardening, motion artifact, or uncertainty"
              className="w-full px-3 py-2 text-xs bg-base border border-border-hairline rounded-lg text-primary"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setIsRadModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSavingRad}>
              {isSavingRad ? 'Saving...' : 'Save Observation'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* MODAL: VERIFY / REFUTE / AMEND OBSERVATION */}
      <Modal
        isOpen={Boolean(verifyTarget)}
        onClose={() => setVerifyTarget(null)}
        title={`Confirm Observation Status: ${verifyStatus.toUpperCase()}`}
        maxWidth="md"
      >
        <form onSubmit={handleConfirmVerification} className="space-y-4">
          {verifyTarget && (
            <div className="p-3 rounded-lg bg-base border border-border-hairline text-xs space-y-1">
              <div className="font-medium text-primary">{verifyTarget.anatomicalRegion}</div>
              <div className="text-secondary">{verifyTarget.observationText}</div>
            </div>
          )}

          {verifyStatus === 'amended' && (
            <div>
              <label className="block text-xs font-medium text-secondary mb-1">Amended Observation Text *</label>
              <textarea
                rows={3}
                required
                value={amendedText}
                onChange={(e) => setAmendedText(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-base border border-border-hairline rounded-lg text-primary"
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setVerifyTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isVerifying}>
              {isVerifying ? 'Updating...' : `Confirm ${verifyStatus}`}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
