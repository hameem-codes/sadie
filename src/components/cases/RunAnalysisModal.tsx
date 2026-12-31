import React, { useState, useEffect, useMemo } from 'react';
import {
  Loader2,
  ShieldAlert,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  Cpu,
  RotateCcw,
} from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { CaseFile, CaseItem, ImagingJob, ImagingJobType, ImagingScanEpoch } from '../../types';
import { api } from '../../services/api';
import { useToast } from '../ui/Toast';

export interface RunAnalysisModalProps {
  isOpen: boolean;
  onClose: () => void;
  caseItem: CaseItem | null;
  files?: CaseFile[];
  activeJobs?: ImagingJob[];
  onComplete?: (updatedCase: CaseItem) => void;
  onImagingJobCreated?: (job: ImagingJob) => void;
}

const VOLUMETRIC_EXTENSIONS = ['.nrrd', '.nhdr', '.nii', '.nii.gz', '.dcm', '.dicom'];

function isProcessableVolume(filename: string): boolean {
  const lower = filename.toLowerCase();
  return VOLUMETRIC_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export const RunAnalysisModal: React.FC<RunAnalysisModalProps> = ({
  isOpen,
  onClose,
  caseItem,
  files = [],
  activeJobs = [],
  onImagingJobCreated,
}) => {
  const { toast } = useToast();
  const [guardrailStatus, setGuardrailStatus] = useState<'checking' | 'blocked' | 'error'>('checking');
  const [guardrailMessage, setGuardrailMessage] = useState<string>('');
  const [selectedFileId, setSelectedFileId] = useState<string>('');
  const [secondaryFileId, setSecondaryFileId] = useState<string>('');
  const [scanEpoch, setScanEpoch] = useState<ImagingScanEpoch>('post_op');
  const [jobType, setJobType] = useState<ImagingJobType>('surface_mirror_distance');
  const [affectedSide, setAffectedSide] = useState<'left' | 'right'>('left');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submittedJob, setSubmittedJob] = useState<ImagingJob | null>(null);

  const volumeFiles = useMemo(() => {
    const source = files.length > 0 ? files : caseItem?.files || [];
    return source.filter((f) => isProcessableVolume(f.name));
  }, [files, caseItem?.files]);

  useEffect(() => {
    if (!isOpen || !caseItem?.id) {
      setSubmittedJob(null);
      return;
    }

    if (volumeFiles.length > 0 && !volumeFiles.some((f) => f.id === selectedFileId)) {
      setSelectedFileId(volumeFiles[0].id);
    }

    let cancelled = false;
    setGuardrailStatus('checking');

    // Query the real backend guardrail endpoint instead of animating simulated progress
    api.runAnalysis(caseItem.id)
      .then(() => {
        if (!cancelled) {
          setGuardrailStatus('blocked');
          setGuardrailMessage('Automated clinical outcome grading remains governed by formal consensus policy.');
        }
      })
      .catch((err: any) => {
        if (cancelled) return;
        if (err?.code === 'CLINICAL_GUARDRAIL_BLOCKED' || err?.status === 501) {
          setGuardrailStatus('blocked');
          setGuardrailMessage(
            err?.message ||
              'Automated clinical evaluation and rubric scoring are strictly prohibited by safety policy.'
          );
        } else {
          setGuardrailStatus('error');
          setGuardrailMessage(err?.message || 'Unable to verify clinical evaluation lock status.');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, caseItem?.id, volumeFiles, selectedFileId]);

  const handleQueueWorkerJob = async () => {
    if (!caseItem || !selectedFileId) return;
    setIsSubmitting(true);
    try {
      const created = await api.createImagingJob(caseItem.id, {
        sourceFileId: selectedFileId,
        secondaryFileId: secondaryFileId || undefined,
        scanEpoch,
        jobType,
        parameters: { affectedSide },
      });
      setSubmittedJob(created);
      onImagingJobCreated?.(created);
      toast({
        type: 'success',
        title: '3D Slicer Job Queued',
        message: `Queued ${jobType} (${scanEpoch}) for worker execution.`,
      });
    } catch (err: any) {
      toast({
        type: 'error',
        title: 'Failed to Queue Imaging Job',
        message: err?.message || 'Could not queue asynchronous 3D Slicer job.',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!caseItem) return null;

  const latestTrackedJob = submittedJob || activeJobs[0] || null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-lg bg-[#8EC5E8]/10 text-[#8EC5E8] border border-[#8EC5E8]/20">
            <Cpu className="w-5 h-5 text-[#8EC5E8]" />
          </div>
          <div>
            <h3 className="font-serif text-xl sm:text-2xl font-medium tracking-tight text-primary leading-tight">
              3D Imaging Processing & Safety Status
            </h3>
            <span className="text-xs text-muted block mt-0.5">
              {caseItem.patientName} ({caseItem.caseNumber}) • {caseItem.procedure}
            </span>
          </div>
        </div>
      }
      maxWidth="xl"
      headerBorder={true}
    >
      <div className="space-y-4 pt-1">
        {/* Governance Lock Notice (Real Backend /analyze Result) */}
        <div className="p-3.5 rounded-xl bg-surface/70 border border-border-hairline space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-primary flex items-center gap-2">
              {guardrailStatus === 'checking' ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#8EC5E8]" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-status-failed" />
              )}
              Automated Outcome Scoring: Governance-Locked
            </span>
            <span className="font-mono text-[10px] px-2 py-0.5 rounded-pill bg-elevated border border-border-hairline text-muted">
              HTTP 501 ENFORCED
            </span>
          </div>
          <p className="text-xs text-secondary leading-relaxed">
            {guardrailMessage || 'Checking clinical governance lock status...'}
          </p>
        </div>

        {/* Real 3D Slicer Asynchronous Job Launcher */}
        <div className="p-4 rounded-xl bg-surface border border-border-hairline space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-medium text-primary flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-status-completed" />
              Asynchronous 3D Slicer Evidence Extraction
            </h4>
            <span className="text-[11px] font-mono text-muted">Unconfirmed Geometric Telemetry Only</span>
          </div>

          {volumeFiles.length === 0 ? (
            <div className="p-3 rounded-lg bg-base border border-border-hairline text-xs text-secondary">
              No processable volumetric scans found (requires <code>.nrrd</code>, <code>.nhdr</code>, <code>.nii</code>, <code>.nii.gz</code>, or <code>.dcm/.dicom</code>). Upload a scan in the Imaging Files tab first.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-[11px] text-muted mb-1">Primary Volumetric Scan</label>
                <select
                  value={selectedFileId}
                  onChange={(e) => setSelectedFileId(e.target.value)}
                  className="w-full bg-base border border-border-hairline rounded-lg px-2.5 py-2 text-primary"
                >
                  {volumeFiles.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name} ({f.size})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-muted mb-1">Scan Epoch</label>
                <select
                  value={scanEpoch}
                  onChange={(e) => setScanEpoch(e.target.value as ImagingScanEpoch)}
                  className="w-full bg-base border border-border-hairline rounded-lg px-2.5 py-2 text-primary"
                >
                  <option value="post_op">Post-Operative Follow-Up</option>
                  <option value="pre_op">Pre-Operative Baseline</option>
                  <option value="baseline">Baseline Reference</option>
                  <option value="followup">Long-Term Follow-Up</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-muted mb-1">Worker Pipeline Mode</label>
                <select
                  value={jobType}
                  onChange={(e) => setJobType(e.target.value as ImagingJobType)}
                  className="w-full bg-base border border-border-hairline rounded-lg px-2.5 py-2 text-primary"
                >
                  <option value="surface_mirror_distance">Contralateral Surface Mirror Distance (ICP + STL)</option>
                  <option value="export_bone_surface">Provisional Bone Surface Export (STL)</option>
                  <option value="inspect_ct_volume">CT Volume Geometry & Header Audit</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-muted mb-1">Paired Pre-Op / Baseline (Optional)</label>
                <select
                  value={secondaryFileId}
                  onChange={(e) => setSecondaryFileId(e.target.value)}
                  className="w-full bg-base border border-border-hairline rounded-lg px-2.5 py-2 text-primary"
                >
                  <option value="">None (Single-volume / contralateral mirror)</option>
                  {volumeFiles
                    .filter((f) => f.id !== selectedFileId)
                    .map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                </select>
              </div>

              {jobType === 'surface_mirror_distance' && (
                <div>
                  <label className="block text-[11px] text-muted mb-1">Affected Side (Reference vs Target)</label>
                  <select
                    value={affectedSide}
                    onChange={(e) => setAffectedSide(e.target.value as 'left' | 'right')}
                    className="w-full bg-base border border-border-hairline rounded-lg px-2.5 py-2 text-primary"
                  >
                    <option value="left">Left Affected (Mirror Right Reference)</option>
                    <option value="right">Right Affected (Mirror Left Reference)</option>
                  </select>
                </div>
              )}
            </div>
          )}

          {latestTrackedJob && (
            <div className="p-3 rounded-lg bg-base border border-border-hairline text-xs space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-mono text-primary">
                  Job {latestTrackedJob.id} • {latestTrackedJob.jobType} ({latestTrackedJob.scanEpoch})
                </span>
                <span className="font-mono px-2 py-0.5 rounded bg-elevated border border-border-hairline text-secondary uppercase text-[10px]">
                  {latestTrackedJob.status} (Attempt {latestTrackedJob.attemptCount}/{latestTrackedJob.maxAttempts})
                </span>
              </div>
              {latestTrackedJob.status === 'failed' && latestTrackedJob.errorMessage && (
                <div className="text-status-failed flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{latestTrackedJob.errorMessage}</span>
                </div>
              )}
              {latestTrackedJob.status === 'succeeded' && (
                <div className="text-status-completed flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Evidence persisted ({latestTrackedJob.humanReviewStatus}) — awaiting clinician review.
                  </span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between gap-3 pt-3 border-t border-border-hairline">
          <span className="text-[11px] text-muted">
            No outcome scores, clinical grades, or autonomous diagnoses are generated.
          </span>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="md" onClick={onClose} className="text-secondary hover:text-primary">
              Close
            </Button>
            {latestTrackedJob?.status === 'failed' && latestTrackedJob.attemptCount < latestTrackedJob.maxAttempts && caseItem && (
              <Button
                variant="outline"
                size="md"
                onClick={async () => {
                  const retried = await api.retryImagingJob(caseItem.id, latestTrackedJob.id);
                  setSubmittedJob(retried);
                  onImagingJobCreated?.(retried);
                }}
                icon={<RotateCcw className="w-3.5 h-3.5" />}
                iconPosition="left"
              >
                Retry Last Job
              </Button>
            )}
            <Button
              variant="primary"
              size="md"
              disabled={isSubmitting || volumeFiles.length === 0 || !selectedFileId}
              onClick={handleQueueWorkerJob}
            >
              {isSubmitting ? 'Queuing...' : 'Queue 3D Slicer Extraction'}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
};
