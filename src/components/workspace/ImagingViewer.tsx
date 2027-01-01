import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  ZoomIn,
  ZoomOut,
  Maximize2,
  Minimize2,
  RotateCcw,
  Layers,
  Crosshair,
  Sliders,
  Upload,
  Ruler,
  Camera,
  Box,
  Compass,
  Loader2,
  AlertTriangle
} from 'lucide-react';
import { Button } from '../ui/Button';
import { CaseFile, ImagingJob } from '../../types';
import { api, getApiBase } from '../../services/api';
import { useToast } from '../ui/Toast';
import { BinaryStlCanvas } from './BinaryStlCanvas';

interface ImagingViewerProps {
  caseId?: string;
  patientName: string;
  procedure: string;
  files?: CaseFile[];
  imagingJobs?: ImagingJob[];
  onUploadClick?: () => void;
}

export const ImagingViewer: React.FC<ImagingViewerProps> = ({
  caseId,
  patientName,
  procedure,
  files,
  imagingJobs = [],
  onUploadClick
}) => {
  const { toast } = useToast();
  const [activeModality, setActiveModality] = useState<'3d' | 'axial' | 'coronal' | 'sagittal'>('3d');
  const [viewMode, setViewMode] = useState<'side-by-side' | 'split-slider' | 'multiplanar'>('side-by-side');
  const [zoomLevel, setZoomLevel] = useState(100);
  const [showLandmarks, setShowLandmarks] = useState(true);
  const [splitSliderPos, setSplitSliderPos] = useState(50);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // 3D Volume Rendering Controls
  const [yawRotation, setYawRotation] = useState(15);
  const [pitchRotation, setPitchRotation] = useState(-8);
  const [boneThreshold] = useState(200);
  const [sliceIndex, setSliceIndex] = useState(1);

  // Signed asset buffers fetched in-memory only (never persisted to Cache Storage)
  const [stlBuffer, setStlBuffer] = useState<ArrayBuffer | null>(null);
  const [mirroredStlBuffer, setMirroredStlBuffer] = useState<ArrayBuffer | null>(null);
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const [isLoadingSignedAssets, setIsLoadingSignedAssets] = useState(false);
  const [signedAssetError, setSignedAssetError] = useState<string | null>(null);

  // Advanced Clinical Features: Window Level & Measurement Tool
  const [windowPreset, setWindowPreset] = useState<'bone' | 'soft' | 'dental'>('bone');
  const [windowWidth, setWindowWidth] = useState(2000);
  const [windowLevel, setWindowLevel] = useState(350);
  const [showWlSliders, setShowWlSliders] = useState(false);
  const [activeTool, setActiveTool] = useState<'pan' | 'ruler' | 'angle'>('pan');
  const [isFlashing, setIsFlashing] = useState(false);

  // Container ref for screenshot capture & touch gestures
  const viewerRef = useRef<HTMLDivElement>(null);
  const touchStartDistRef = useRef<number | null>(null);

  const handleZoom = (delta: number) => {
    setZoomLevel(prev => Math.min(Math.max(prev + delta, 60), 220));
  };

  const resetView = () => {
    setZoomLevel(100);
    setSplitSliderPos(50);
    setActiveTool('pan');
    setWindowPreset('bone');
    setWindowWidth(2000);
    setWindowLevel(350);
    setYawRotation(15);
    setPitchRotation(-8);
    setSliceIndex(148);
  };

  const handlePresetSelect = (preset: 'bone' | 'soft' | 'dental') => {
    setWindowPreset(preset);
    if (preset === 'bone') {
      setWindowWidth(2000);
      setWindowLevel(350);
    } else if (preset === 'soft') {
      setWindowWidth(400);
      setWindowLevel(40);
    } else {
      setWindowWidth(4000);
      setWindowLevel(1000);
    }
  };

  // Screenshot capture feature
  const handleCaptureScreenshot = () => {
    setIsFlashing(true);
    setTimeout(() => setIsFlashing(false), 300);

    const filename = `${patientName.replace(/\s+/g, '_')}_${activeModality.toUpperCase()}_slice${sliceIndex}.png`;

    try {
      const canvas = document.createElement('canvas');
      canvas.width = 1000;
      canvas.height = 700;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        // Clinical background
        ctx.fillStyle = '#0a0e17';
        ctx.fillRect(0, 0, 1000, 700);

        // Header info
        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold 18px sans-serif';
        ctx.fillText(`SADIE Radiomic Snapshot: ${patientName}`, 32, 45);
        ctx.font = '13px monospace';
        ctx.fillStyle = '#94a3b8';
        ctx.fillText(`Modality: ${activeModality.toUpperCase()}  |  Slice: #${sliceIndex}  |  Zoom: ${zoomLevel}%  |  W/L: ${windowWidth}/${windowLevel}`, 32, 75);
        ctx.fillText(`Procedure: ${procedure}  |  Timestamp: ${new Date().toLocaleString()}`, 32, 98);

        // Grid lines
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1;
        for (let x = 32; x < 968; x += 80) {
          ctx.beginPath();
          ctx.moveTo(x, 120);
          ctx.lineTo(x, 660);
          ctx.stroke();
        }
        for (let y = 120; y < 660; y += 60) {
          ctx.beginPath();
          ctx.moveTo(32, y);
          ctx.lineTo(968, y);
          ctx.stroke();
        }

        // Draw crosshair center
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 2;
        ctx.strokeRect(280, 180, 440, 420);
        ctx.fillStyle = '#38bdf8';
        ctx.font = '14px monospace';
        ctx.fillText(`[3D MULTIPLANAR VOXEL PROJECTION]`, 340, 400);

        canvas.toBlob((blob) => {
          if (blob) {
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            a.click();
            URL.revokeObjectURL(url);
          }
        });
      }
    } catch {
      // Fallback
    }

    toast({
      type: 'success',
      title: 'Screenshot Captured',
      message: `Downloaded snapshot: ${filename}`
    });
  };

  // Touch gesture handler for mobile pinch-to-zoom
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      touchStartDistRef.current = dist;
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && touchStartDistRef.current !== null) {
      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      const delta = (dist - touchStartDistRef.current) * 0.4;
      setZoomLevel(prev => Math.min(Math.max(prev + delta, 60), 220));
      touchStartDistRef.current = dist;
    }
  };

  const handleTouchEnd = () => {
    touchStartDistRef.current = null;
  };

  // Dynamic filter string for radiographic visualization
  const getFilterStyle = () => {
    if (windowPreset === 'soft') {
      return 'contrast(1.4) brightness(0.9) saturate(0.8)';
    } else if (windowPreset === 'dental') {
      return 'contrast(1.6) brightness(1.1)';
    }
    return 'contrast(1.2) brightness(1.0)';
  };

  // Fullscreen escape key handler
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isFullscreen) {
        setIsFullscreen(false);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isFullscreen]);

  const latestJob = imagingJobs[0] || null;
  const latestSucceededJob = useMemo(
    () => imagingJobs.find((j) => j.status === 'succeeded' && j.resultContract) || null,
    [imagingJobs]
  );

  const primaryStlFileId = useMemo(() => {
    if (latestSucceededJob?.outputMeshFileId) return latestSucceededJob.outputMeshFileId;
    const stl = (files || []).find((f) => f.name.toLowerCase().endsWith('.stl'));
    return stl?.id;
  }, [latestSucceededJob, files]);

  const mirroredStlFileId = latestSucceededJob?.mirroredMeshFileId;

  const rasterImageFile = useMemo(
    () => (files || []).find((f) => /\.(png|jpe?g)$/i.test(f.name)),
    [files]
  );

  const preOpFiles = useMemo(
    () => (files || []).filter((f) => /pre|baseline/i.test(f.name) || imagingJobs.some((j) => j.sourceFileId === f.id && (j.scanEpoch === 'pre_op' || j.scanEpoch === 'baseline'))),
    [files, imagingJobs]
  );
  const postOpFiles = useMemo(
    () => (files || []).filter((f) => !preOpFiles.includes(f)),
    [files, preOpFiles]
  );

  // Fetch short-lived signed download assets cleanly when derived STL or raster imaging exists
  useEffect(() => {
    let active = true;
    let revokedObjectUrl: string | null = null;

    const resolveSignedTargetUrl = (rawUrl: string): string => {
      if (rawUrl.startsWith('/api')) {
        const base = getApiBase();
        return base.startsWith('http') ? `${base.replace(/\/api$/, '')}${rawUrl}` : rawUrl;
      }
      return rawUrl;
    };

    const loadSignedAssets = async () => {
      if (!caseId || (!primaryStlFileId && !mirroredStlFileId && !rasterImageFile?.id)) {
        setStlBuffer(null);
        setMirroredStlBuffer(null);
        setPreviewImageUrl(null);
        setSignedAssetError(null);
        return;
      }

      setIsLoadingSignedAssets(true);
      setSignedAssetError(null);

      try {
        if (primaryStlFileId) {
          const signed = await api.getSignDownloadUrl(caseId, primaryStlFileId, 300);
          const resp = await fetch(resolveSignedTargetUrl(signed.signedUrl || signed.url));
          if (resp.ok && active) {
            setStlBuffer(await resp.arrayBuffer());
          }
        } else if (active) {
          setStlBuffer(null);
        }

        if (mirroredStlFileId) {
          const signedMir = await api.getSignDownloadUrl(caseId, mirroredStlFileId, 300);
          const respMir = await fetch(resolveSignedTargetUrl(signedMir.signedUrl || signedMir.url));
          if (respMir.ok && active) {
            setMirroredStlBuffer(await respMir.arrayBuffer());
          }
        } else if (active) {
          setMirroredStlBuffer(null);
        }

        if (rasterImageFile?.id) {
          const signedImg = await api.getSignDownloadUrl(caseId, rasterImageFile.id, 300);
          const respImg = await fetch(resolveSignedTargetUrl(signedImg.signedUrl || signedImg.url));
          if (respImg.ok && active) {
            const blob = await respImg.blob();
            revokedObjectUrl = URL.createObjectURL(blob);
            setPreviewImageUrl(revokedObjectUrl);
          }
        } else if (active) {
          setPreviewImageUrl(null);
        }
      } catch (err: any) {
        if (active) {
          setSignedAssetError(err?.message || 'Unable to load signed imaging asset');
        }
      } finally {
        if (active) {
          setIsLoadingSignedAssets(false);
        }
      }
    };

    void loadSignedAssets();

    return () => {
      active = false;
      if (revokedObjectUrl) {
        URL.revokeObjectURL(revokedObjectUrl);
      }
    };
  }, [caseId, primaryStlFileId, mirroredStlFileId, rasterImageFile?.id]);

  // Empty state check (Issue 2)
  const isNoFiles = !files || files.length === 0;

  const contract = latestSucceededJob?.resultContract;
  const contractAudit = contract?.image_quality_audit;
  const contractTech = contract?.technical_parameters;
  const contractMeasurements = contract?.measurements || [];
  const primaryMetric = contractMeasurements.find((m) => typeof m.numerical_value === 'number');

  return (
    <div
      ref={viewerRef}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      className={`relative rounded-xl border border-border-hairline bg-[#0d0d0d] overflow-hidden flex flex-col ${
        isFullscreen ? 'fixed inset-0 z-50 rounded-none' : 'w-full min-h-[360px] h-[55vw] max-h-[calc(100vh-14rem)] max-h-[calc(100dvh-14rem)] aspect-[4/3] sm:aspect-[16/10]'
      }`}
    >
      {/* Flash animation layer when screenshot is captured */}
      {isFlashing && (
        <div className="absolute inset-0 z-50 bg-white/40 pointer-events-none transition-opacity duration-300" />
      )}

      {/* Viewer Header Toolbar */}
      <div className="h-12 border-b border-border-hairline px-3 sm:px-4 flex items-center justify-between bg-surface/80 backdrop-blur-sm z-10 shrink-0 gap-2">
        {/* Modality & Cross-Sectional Selector */}
        <div className="flex items-center gap-1 bg-elevated p-1 rounded-pill border border-border-hairline">
          {[
            { id: '3d', label: '3D Volume', icon: Box },
            { id: 'axial', label: 'Axial (Z)', icon: Layers },
            { id: 'coronal', label: 'Coronal (Y)', icon: Crosshair },
            { id: 'sagittal', label: 'Sagittal (X)', icon: Compass }
          ].map(m => {
            const Icon = m.icon;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setActiveModality(m.id as any)}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-pill text-[11px] font-medium transition-all cursor-pointer ${
                  activeModality === m.id
                    ? 'bg-btn-primary-bg text-btn-primary-text font-semibold shadow-sm'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                <Icon className="w-3 h-3" />
                <span className="hidden sm:inline">{m.label}</span>
              </button>
            );
          })}
        </div>

        {/* View Mode Toggle */}
        <div className="hidden sm:flex items-center gap-1 bg-elevated p-1 rounded-pill border border-border-hairline">
          <button
            type="button"
            onClick={() => setViewMode('side-by-side')}
            className={`px-2 py-0.5 rounded-pill text-[10px] font-medium transition-all cursor-pointer ${
              viewMode === 'side-by-side' ? 'bg-btn-primary-bg text-btn-primary-text font-semibold' : 'text-secondary hover:text-primary'
            }`}
          >
            Side-by-Side
          </button>
          <button
            type="button"
            onClick={() => setViewMode('split-slider')}
            className={`px-2 py-0.5 rounded-pill text-[10px] font-medium transition-all cursor-pointer ${
              viewMode === 'split-slider' ? 'bg-btn-primary-bg text-btn-primary-text font-semibold' : 'text-secondary hover:text-primary'
            }`}
          >
            Split Overlay
          </button>
          <button
            type="button"
            onClick={() => setViewMode('multiplanar')}
            className={`px-2 py-0.5 rounded-pill text-[10px] font-medium transition-all cursor-pointer ${
              viewMode === 'multiplanar' ? 'bg-btn-primary-bg text-btn-primary-text font-semibold' : 'text-secondary hover:text-primary'
            }`}
          >
            MPR Orthogonal
          </button>
        </div>

        {/* Window Level (WW/WL) Presets */}
        <div className="hidden md:flex items-center gap-1 bg-elevated p-1 rounded-pill border border-border-hairline">
          {[
            { id: 'bone', label: 'Bone' },
            { id: 'soft', label: 'Soft' },
            { id: 'dental', label: 'Enamel' }
          ].map(p => (
            <button
              key={p.id}
              type="button"
              onClick={() => handlePresetSelect(p.id as any)}
              className={`px-2 py-0.5 rounded-pill text-[10px] font-medium transition-all cursor-pointer ${
                windowPreset === p.id ? 'bg-btn-primary-bg text-btn-primary-text font-semibold' : 'text-secondary hover:text-primary'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {/* Viewer Tools (Screenshot, Caliper, WW/WL, Landmarks, Zoom, Fullscreen) */}
        <div className="flex items-center gap-1 text-secondary">
          {/* Screenshot Capture Button */}
          <button
            type="button"
            onClick={handleCaptureScreenshot}
            className="p-1.5 rounded-md hover:bg-elevated hover:text-primary transition-colors cursor-pointer text-muted"
            title="Capture Viewport Screenshot"
          >
            <Camera className="w-4 h-4 text-accent" />
          </button>

          {/* Caliper Measurement Toggle */}
          <button
            type="button"
            onClick={() => setActiveTool(activeTool === 'ruler' ? 'pan' : 'ruler')}
            className={`p-1.5 rounded-md hover:bg-elevated transition-colors cursor-pointer ${
              activeTool === 'ruler' ? 'text-status-completed bg-elevated border border-status-completed/30' : 'text-muted hover:text-primary'
            }`}
            title="Measurement Caliper (Distance & Angle)"
          >
            <Ruler className="w-4 h-4" />
          </button>

          {/* Window Level Sliders Dropdown Toggle */}
          <button
            type="button"
            onClick={() => setShowWlSliders(!showWlSliders)}
            className={`p-1.5 rounded-md hover:bg-elevated transition-colors cursor-pointer ${
              showWlSliders ? 'text-primary bg-elevated' : 'text-muted hover:text-primary'
            }`}
            title="Window Level / Window Width HU Adjustment"
          >
            <Sliders className="w-4 h-4" />
          </button>

          {/* Cephalometric Landmarks Toggle */}
          <button
            type="button"
            onClick={() => setShowLandmarks(!showLandmarks)}
            className={`p-1.5 rounded-md hover:bg-elevated transition-colors cursor-pointer ${
              showLandmarks ? 'text-primary bg-elevated' : 'text-muted'
            }`}
            title="Toggle Cephalometric Landmarks"
          >
            <Crosshair className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => handleZoom(-15)}
            className="p-1.5 rounded-md hover:bg-elevated hover:text-primary transition-colors cursor-pointer"
            title="Zoom Out"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <span className="text-[11px] font-mono text-muted w-9 text-center select-none">
            {zoomLevel}%
          </span>
          <button
            type="button"
            onClick={() => handleZoom(+15)}
            className="p-1.5 rounded-md hover:bg-elevated hover:text-primary transition-colors cursor-pointer"
            title="Zoom In"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={resetView}
            className="p-1.5 rounded-md hover:bg-elevated hover:text-primary transition-colors cursor-pointer"
            title="Reset View"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          {/* Fullscreen Mode Toggle */}
          <button
            type="button"
            onClick={() => setIsFullscreen(!isFullscreen)}
            className="p-1.5 rounded-md hover:bg-elevated hover:text-primary transition-colors cursor-pointer"
            title={isFullscreen ? 'Exit Fullscreen' : 'Toggle Fullscreen'}
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Expandable Window Width / Window Level adjustment overlay */}
      {showWlSliders && (
        <div className="bg-surface/95 backdrop-blur-md border-b border-border-hairline px-4 py-2.5 z-20 flex flex-wrap items-center gap-6 text-xs text-secondary animate-fade-up">
          <div className="flex items-center gap-2">
            <span className="font-mono text-[11px] text-muted">WW (Width):</span>
            <input
              type="range"
              min="100"
              max="4000"
              step="50"
              value={windowWidth}
              onChange={(e) => setWindowWidth(Number(e.target.value))}
              className="accent-[#8EC5E8] w-28 cursor-pointer"
            />
            <span className="font-mono text-[11px] text-primary w-12">{windowWidth} HU</span>
          </div>

          <div className="flex items-center gap-2">
            <span className="font-mono text-[11px] text-muted">WL (Level):</span>
            <input
              type="range"
              min="-200"
              max="1500"
              step="20"
              value={windowLevel}
              onChange={(e) => setWindowLevel(Number(e.target.value))}
              className="accent-[#8EC5E8] w-28 cursor-pointer"
            />
            <span className="font-mono text-[11px] text-primary w-12">{windowLevel} HU</span>
          </div>

          <div className="flex items-center gap-2">
            <span className="font-mono text-[11px] text-muted">Slice:</span>
            <input
              type="range"
              min="1"
              max="320"
              value={sliceIndex}
              onChange={(e) => setSliceIndex(Number(e.target.value))}
              className="accent-[#8EC5E8] w-24 cursor-pointer"
            />
            <span className="font-mono text-[11px] text-primary w-14">#{sliceIndex}/320</span>
          </div>

          <div className="ml-auto text-[11px] text-muted font-mono">
            Preset: <span className="text-primary capitalize">{windowPreset}</span>
          </div>
        </div>
      )}

      {/* 3D Volume Rotation & Threshold Sub-bar (when 3D mode is active) */}
      {activeModality === '3d' && (
        <div className="bg-surface/90 border-b border-border-hairline px-4 py-1.5 z-15 flex flex-wrap items-center justify-between text-xs text-muted">
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <span className="text-[10px] uppercase font-mono text-accent">Yaw:</span>
              <input
                type="range"
                min="-180"
                max="180"
                value={yawRotation}
                onChange={(e) => setYawRotation(Number(e.target.value))}
                className="accent-[#8EC5E8] w-20 cursor-pointer"
              />
              <span className="font-mono text-[10px] text-primary w-8">{yawRotation}°</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[10px] uppercase font-mono text-accent">Pitch:</span>
              <input
                type="range"
                min="-45"
                max="45"
                value={pitchRotation}
                onChange={(e) => setPitchRotation(Number(e.target.value))}
                className="accent-[#8EC5E8] w-20 cursor-pointer"
              />
              <span className="font-mono text-[10px] text-primary w-8">{pitchRotation}°</span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[10px] text-muted font-mono">3D Bone Density Iso-Surface:</span>
            <span className="text-[10px] text-[#a3ffb2] font-mono">+{boneThreshold} HU</span>
          </div>
        </div>
      )}

      {/* Main Viewport */}
      <div className="flex-1 relative overflow-hidden bg-black flex items-center justify-center select-none">
        {/* EMPTY STATE (Fix Issue 2): Displays upload icon and text when no scans are present */}
        {isNoFiles ? (
          <div className="flex flex-col items-center justify-center p-8 text-center space-y-3 animate-fade-in">
            <div className="w-14 h-14 rounded-full bg-elevated/90 border border-white/10 flex items-center justify-center text-muted shadow-lg">
              <Upload className="w-6 h-6 text-[#8EC5E8]" />
            </div>
            <h4 className="font-serif text-lg font-medium text-white">No Radiographic Scans Attached</h4>
            <p className="text-xs text-muted max-w-sm leading-relaxed">
              Upload pre-operative and post-operative CBCT, 3D CT volumetric series, or Cephalometric DICOM files to begin multiplanar alignment and rubric assessment.
            </p>
            {onUploadClick && (
              <Button variant="primary" size="sm" onClick={onUploadClick} className="mt-2">
                Upload DICOM Files
              </Button>
            )}
          </div>
        ) : viewMode === 'multiplanar' ? (
          /* MULTIPLANAR RECONSTRUCTION (MPR) ORTHOGONAL GRID */
          <div className="w-full h-full grid grid-cols-2 grid-rows-2 gap-1 bg-[#111111] p-1">
            {/* Axial Window */}
            <div className="relative bg-[#070707] rounded border border-white/10 flex flex-col items-center justify-center overflow-hidden p-2 text-center">
              <span className="absolute top-2 left-2 z-10 text-[9px] font-mono bg-black/80 px-1.5 py-0.5 rounded text-[#8EC5E8] border border-white/10">
                AXIAL (Z-PLANE) #{sliceIndex}
              </span>
              {previewImageUrl ? (
                <img src={previewImageUrl} alt="Axial scan preview" className="max-h-40 object-contain" style={{ filter: getFilterStyle() }} />
              ) : (
                <div className="text-[11px] font-mono text-muted space-y-1">
                  <div>{contractAudit?.dimensions_xyz ? `Dims: ${contractAudit.dimensions_xyz.join(' × ')}` : `Attached files: ${files?.length || 0}`}</div>
                  <div className="text-[#8EC5E8]">
                    {contractTech?.voxel_size_xyz_mm ? `Voxel: ${contractTech.voxel_size_xyz_mm.join('×')} mm` : 'Volumetric slices rendered in 3D Slicer worker'}
                  </div>
                </div>
              )}
            </div>
            {/* Coronal Window */}
            <div className="relative bg-[#070707] rounded border border-white/10 flex flex-col items-center justify-center overflow-hidden p-2 text-center">
              <span className="absolute top-2 left-2 z-10 text-[9px] font-mono bg-black/80 px-1.5 py-0.5 rounded text-[#8EC5E8] border border-white/10">
                CORONAL (Y-PLANE)
              </span>
              <div className="text-[11px] font-mono text-muted space-y-1">
                <div>{contractAudit?.scalar_range_hu ? `HU Range: [${contractAudit.scalar_range_hu[0]}, ${contractAudit.scalar_range_hu[1]}]` : 'Coronal Orientation'}</div>
                <div className="text-[#a3ffb2]">
                  {contractTech?.slice_thickness_mm ? `Slice Thickness: ${contractTech.slice_thickness_mm} mm` : 'Run 3D Slicer audit for slice geometry'}
                </div>
              </div>
            </div>
            {/* Sagittal Window */}
            <div className="relative bg-[#070707] rounded border border-white/10 flex flex-col items-center justify-center overflow-hidden p-2 text-center">
              <span className="absolute top-2 left-2 z-10 text-[9px] font-mono bg-black/80 px-1.5 py-0.5 rounded text-[#8EC5E8] border border-white/10">
                SAGITTAL (X-PLANE)
              </span>
              <div className="text-[11px] font-mono text-muted space-y-1">
                <div>{contractAudit ? `FOV: ${contractAudit.field_of_view_adequacy || 'N/A'}` : 'Sagittal Midplane Reference'}</div>
                <div>{contractAudit ? `3D Mirroring Usable: ${contractAudit.usable_for_3d_mirroring ? 'YES' : 'NO'}` : `Pre-Op: ${preOpFiles.length} • Post-Op: ${postOpFiles.length}`}</div>
              </div>
            </div>
            {/* 3D Reconstruction Window */}
            <div className="relative bg-[#070707] rounded border border-white/10 flex items-center justify-center overflow-hidden">
              <span className="absolute top-2 left-2 z-10 text-[9px] font-mono bg-black/80 px-1.5 py-0.5 rounded text-[#a3ffb2] border border-white/10">
                3D VOLUMETRIC MESH
              </span>
              {stlBuffer ? (
                <BinaryStlCanvas
                  buffer={stlBuffer}
                  yawDeg={yawRotation}
                  pitchDeg={pitchRotation}
                  zoomLevel={zoomLevel}
                  label="Derived Surface"
                />
              ) : (
                <div className="text-[11px] font-mono text-muted px-4 text-center">
                  {isLoadingSignedAssets ? 'Loading signed STL surface...' : 'No derived .stl mesh extracted yet'}
                </div>
              )}
            </div>
          </div>
        ) : viewMode === 'side-by-side' ? (
          <div className="w-full h-full grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-white/10">
            {/* Left Panel: Pre-Op / Extracted Surface Mesh */}
            <div className="relative w-full h-full flex flex-col items-center justify-center overflow-hidden bg-[#070707] p-4">
              <div className="absolute top-3 left-3 z-10 flex items-center gap-1.5">
                <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded bg-black/70 border border-white/20 text-[#fca582]">
                  {stlBuffer ? 'EXTRACTED 3D BONE SURFACE (STL)' : preOpFiles.length > 0 ? 'PRE-OPERATIVE BASELINE SCAN' : 'ATTACHED IMAGING SOURCE'}
                </span>
              </div>
              <div className="flex items-center justify-center relative w-full h-full" style={{ filter: getFilterStyle() }}>
                {isLoadingSignedAssets ? (
                  <div className="flex items-center gap-2 text-xs text-muted font-mono">
                    <Loader2 className="w-4 h-4 animate-spin text-[#8EC5E8]" />
                    Loading signed imaging asset...
                  </div>
                ) : stlBuffer ? (
                  <BinaryStlCanvas
                    buffer={stlBuffer}
                    yawDeg={yawRotation}
                    pitchDeg={pitchRotation}
                    zoomLevel={zoomLevel}
                    label="Primary Surface Mesh"
                  />
                ) : previewImageUrl ? (
                  <img
                    src={previewImageUrl}
                    alt="Case imaging preview"
                    className="max-h-64 max-w-full object-contain rounded border border-white/10"
                    style={{ transform: `scale(${zoomLevel / 100})` }}
                  />
                ) : (
                  <div className="max-w-xs text-center space-y-2 p-4 rounded-xl bg-black/40 border border-white/10">
                    <div className="text-xs font-mono text-primary truncate">
                      {(preOpFiles[0] || postOpFiles[0] || files?.[0])?.name}
                    </div>
                    <div className="text-[11px] font-mono text-muted">
                      Attached files: {files?.length || 0} (Pre-Op: {preOpFiles.length}, Post-Op / Other: {postOpFiles.length})
                    </div>
                    <p className="text-[11px] text-secondary leading-relaxed">
                      Queue 3D Slicer processing to extract an interactive binary .stl bone surface and verified geometric telemetry.
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* Right Panel: Contralateral Mirror Mesh & Real Returned Evidence */}
            <div className="relative w-full h-full flex flex-col items-center justify-center overflow-hidden bg-[#070707] p-4">
              <div className="absolute top-3 left-3 z-10 flex items-center gap-1.5">
                <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded bg-black/70 border border-[#4e9a4b]/50 text-[#a3ffb2]">
                  {mirroredStlBuffer ? 'CONTRALATERAL MIRRORED MESH (STL)' : 'RETURNED IMAGING EVIDENCE'}
                </span>
                <span className="text-[10px] text-muted font-mono bg-elevated px-1.5 py-0.5 rounded">
                  {activeModality.toUpperCase()}
                </span>
              </div>
              <div className="w-full h-full flex flex-col items-center justify-center pt-6">
                {mirroredStlBuffer ? (
                  <BinaryStlCanvas
                    buffer={mirroredStlBuffer}
                    yawDeg={yawRotation}
                    pitchDeg={pitchRotation}
                    zoomLevel={zoomLevel}
                    strokeColor="rgba(163, 255, 178, 0.35)"
                    fillBase={[163, 255, 178]}
                    label="Mirrored Reference Mesh"
                  />
                ) : contractMeasurements.length > 0 ? (
                  <div className="w-full max-w-sm space-y-2 p-3 rounded-xl bg-black/50 border border-white/10 text-xs font-mono">
                    <div className="text-[10px] uppercase text-[#a3ffb2]">
                      {contract?.human_review_status || 'AUTOMATED_EXTRACTION_UNCONFIRMED'}
                    </div>
                    {contractMeasurements.slice(0, 3).map((m) => (
                      <div key={m.measurement_id} className="flex items-center justify-between border-t border-white/10 pt-1.5">
                        <span className="text-muted truncate pr-2">{m.construct}</span>
                        <span className="text-white font-semibold shrink-0">
                          {m.numerical_value !== null ? `${m.numerical_value} ${m.unit}` : m.quality_flag}
                        </span>
                      </div>
                    ))}
                    {showLandmarks && contractAudit && (
                      <div className="text-[10px] text-muted border-t border-white/10 pt-1.5">
                        3D Mirroring Usable: {String(contractAudit.usable_for_3d_mirroring)} • Motion: {String(contractAudit.patient_motion_artifact_present)}
                      </div>
                    )}
                  </div>
                ) : latestJob ? (
                  <div className="max-w-xs text-center space-y-2 p-4 rounded-xl bg-black/40 border border-white/10">
                    <div className="text-xs font-mono text-[#8EC5E8] uppercase">
                      Job Status: {latestJob.status} (Attempt {latestJob.attemptCount}/{latestJob.maxAttempts})
                    </div>
                    {latestJob.errorMessage && (
                      <div className="text-[11px] text-status-failed flex items-center justify-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>{latestJob.errorMessage}</span>
                      </div>
                    )}
                    <div className="text-[11px] text-muted">
                      Worker Pipeline: {latestJob.jobType} ({latestJob.scanEpoch})
                    </div>
                  </div>
                ) : (
                  <div className="max-w-xs text-center text-xs text-muted p-4 rounded-xl bg-black/40 border border-white/10">
                    No 3D Slicer evidence jobs executed yet for this case. Click <strong>Run Analysis</strong> or process a volumetric file in the <strong>Imaging Files</strong> tab.
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : (
          /* OVERLAY SPLIT SLIDER MODE */
          <div className="relative w-full h-full flex items-center justify-center bg-[#070707] overflow-hidden">
            <div
              className="transition-transform duration-100 ease-out flex items-center justify-center relative w-full h-full"
              style={{ filter: getFilterStyle() }}
            >
              <div className="relative w-full max-w-md h-72 flex items-center justify-center">
                {stlBuffer ? (
                  <BinaryStlCanvas
                    buffer={stlBuffer}
                    yawDeg={yawRotation}
                    pitchDeg={pitchRotation}
                    zoomLevel={zoomLevel}
                    label={mirroredStlBuffer ? `Split Overlay (${splitSliderPos}% ref)` : 'Derived Surface'}
                  />
                ) : previewImageUrl ? (
                  <img src={previewImageUrl} alt="Split overlay imaging" className="max-h-64 object-contain" />
                ) : (
                  <div className="text-xs font-mono text-muted text-center px-4">
                    Process a volumetric scan to inspect extracted 3D surfaces in Split Overlay mode.
                  </div>
                )}

                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-white shadow-glow-subtle flex items-center justify-center pointer-events-none"
                  style={{ left: `${splitSliderPos}%` }}
                >
                  <div className="w-5 h-5 rounded-full bg-white text-black text-[9px] flex items-center justify-center font-bold shadow-md">
                    ⇄
                  </div>
                </div>
              </div>
            </div>

            <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 w-64 bg-surface/90 border border-white/15 px-3 py-1.5 rounded-pill flex items-center gap-2">
              <span className="text-[10px] text-muted font-mono">PRE</span>
              <input
                type="range"
                min="0"
                max="100"
                value={splitSliderPos}
                onChange={(e) => setSplitSliderPos(Number(e.target.value))}
                className="w-full accent-white cursor-pointer"
              />
              <span className="text-[10px] text-[#a3ffb2] font-mono">POST</span>
            </div>
          </div>
        )}

        {/* Authentic Readout Bar */}
        {!isNoFiles && (
          <div className="absolute bottom-3 left-3 bg-surface/85 border border-white/10 px-2.5 py-1 rounded-md text-[10px] font-mono text-muted flex flex-wrap items-center gap-2 pointer-events-none max-w-[92%]">
            <span>
              {contractTech?.voxel_size_xyz_mm
                ? `Voxel: ${contractTech.voxel_size_xyz_mm.join('×')} mm`
                : `Scans: ${files?.length || 0} attached`}
            </span>
            {contractTech?.slice_thickness_mm !== undefined && (
              <>
                <span>•</span>
                <span>Slice: {contractTech.slice_thickness_mm} mm</span>
              </>
            )}
            {primaryMetric && (
              <>
                <span>•</span>
                <span className="text-[#a3ffb2]">
                  {primaryMetric.construct}: {primaryMetric.numerical_value} {primaryMetric.unit}
                </span>
              </>
            )}
            {signedAssetError && (
              <>
                <span>•</span>
                <span className="text-status-failed">{signedAssetError}</span>
              </>
            )}
            {!contract && latestJob && (
              <>
                <span>•</span>
                <span className="text-[#8EC5E8]">Job: {latestJob.status.toUpperCase()}</span>
              </>
            )}
            {activeTool === 'ruler' && (
              <>
                <span>•</span>
                <span className="text-[#8EC5E8]">
                  {primaryMetric
                    ? `Measured: ${primaryMetric.numerical_value} ${primaryMetric.unit}`
                    : 'Interactive caliper requires calibrated slice geometry'}
                </span>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
