#!/usr/bin/env python
"""
3D Slicer Headless Python Script: Contralateral Surface Mirroring & Distance Metrics
Phase 03 Step 02 Implementation

Canonical entrypoint: scripts/slicer/surface_mirror_distance.py
Wrapper alias:        src/slicer_scripts/adrab_surface_mirror_distance.py

Reuses:
- scripts/slicer/inspect_ct_volume.py (volume loading, geometry, HU range, slice thickness)
- scripts/slicer/export_bone_surface.py (provisional HU thresholding & STL/VTK mesh export)
- src/imaging_pipeline_adapter.py (ImagingEvidenceOutputContract validation & normalization)

Computes genuine contralateral mid-sagittal mirrored Iterative Closest Point (ICP)
surface distances (MSD, RMSD, Maximum Deviation in MILLIMETERS) via VTK inside 3D Slicer.
Never fabricates measurements, never writes PHI, and never emits clinical grades.
"""

import os
import sys
import re
import math
import json
import hashlib
import argparse
from datetime import datetime, timezone
from typing import Dict, Any, List, Optional, Tuple

_REPO_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

from scripts.slicer.inspect_ct_volume import (
    inspect_volume_in_slicer,
    is_supported_volume_input,
    SUPPORTED_VOLUME_EXTENSIONS,
)
from scripts.slicer.export_bone_surface import (
    export_surface_in_slicer,
    is_supported_mesh_output,
    SUPPORTED_MESH_EXTENSIONS,
)
from src.imaging_pipeline_adapter import ImagingPipelineAdapter

CASE_ID_RE = re.compile(r"^CASE-[A-Z0-9]{4,12}$")


def compute_direction_obliquity_deg(direction_matrix: Optional[List[List[float]]]) -> float:
    """Computes angular deviation (degrees) of the slice normal axis from RAS superior-inferior (0,0,1)."""
    if not direction_matrix or len(direction_matrix) < 3 or len(direction_matrix[2]) < 3:
        return 0.0
    col_z = [direction_matrix[0][2], direction_matrix[1][2], direction_matrix[2][2]]
    norm = math.sqrt(sum(v * v for v in col_z))
    if norm <= 1e-9:
        return 0.0
    cos_theta = min(1.0, max(-1.0, abs(col_z[2]) / norm))
    return round(math.degrees(math.acos(cos_theta)), 4)


def compute_surface_mirror_metrics_vtk(
    poly_data: Any,
    affected_side: str = "left",
    midsagittal_x: Optional[float] = None,
    mirrored_output_mesh_path: Optional[str] = None,
    icp_iterations: int = 50,
) -> Dict[str, Any]:
    """
    Splits a closed VTK bone polydata surface across the sagittal plane X = midsagittal_x,
    mirrors the contralateral reference half across X = midsagittal_x, aligns it onto
    the affected side with VTK ICP, and measures vertex-to-surface distances.
    """
    import vtk  # type: ignore

    if poly_data is None or poly_data.GetNumberOfPoints() == 0 or poly_data.GetNumberOfPolys() == 0:
        return {
            "status": "UNMEASURABLE_EMPTY_SURFACE",
            "reason": "Input polydata contains zero vertices or polygons.",
        }

    bounds = list(poly_data.GetBounds())  # (xmin, xmax, ymin, ymax, zmin, zmax)
    plane_x = float(midsagittal_x) if midsagittal_x is not None else 0.5 * (bounds[0] + bounds[1])

    # In RAS coordinates: +X is anatomical Right, -X is anatomical Left.
    # Affected left => target is x <= plane_x, contralateral ref is x >= plane_x.
    plane_affected = vtk.vtkPlane()
    plane_affected.SetOrigin(plane_x, 0.0, 0.0)

    plane_contra = vtk.vtkPlane()
    plane_contra.SetOrigin(plane_x, 0.0, 0.0)

    side_norm = affected_side.strip().lower()
    if side_norm == "right":
        # Keep x >= plane_x as affected; x <= plane_x as contralateral
        plane_affected.SetNormal(1.0, 0.0, 0.0)
        plane_contra.SetNormal(-1.0, 0.0, 0.0)
    else:
        # Keep x <= plane_x as affected; x >= plane_x as contralateral
        plane_affected.SetNormal(-1.0, 0.0, 0.0)
        plane_contra.SetNormal(1.0, 0.0, 0.0)

    clip_affected = vtk.vtkClipPolyData()
    clip_affected.SetInputData(poly_data)
    clip_affected.SetClipFunction(plane_affected)
    clip_affected.Update()
    affected_poly = clip_affected.GetOutput()

    clip_contra = vtk.vtkClipPolyData()
    clip_contra.SetInputData(poly_data)
    clip_contra.SetClipFunction(plane_contra)
    clip_contra.Update()
    contra_poly = clip_contra.GetOutput()

    if (
        affected_poly.GetNumberOfPoints() < 10
        or affected_poly.GetNumberOfPolys() < 4
        or contra_poly.GetNumberOfPoints() < 10
        or contra_poly.GetNumberOfPolys() < 4
    ):
        return {
            "status": "UNMEASURABLE_ABSENT_CONTRALATERAL",
            "plane_x_mm": plane_x,
            "affected_points": int(affected_poly.GetNumberOfPoints()),
            "contralateral_points": int(contra_poly.GetNumberOfPoints()),
            "reason": "Insufficient surface geometry on affected or contralateral side of midsagittal plane.",
        }

    # Reflect contralateral side across X = plane_x: T(+plane_x) * Scale(-1, 1, 1) * T(-plane_x)
    mirror_tx = vtk.vtkTransform()
    mirror_tx.PostMultiply()
    mirror_tx.Translate(-plane_x, 0.0, 0.0)
    mirror_tx.Scale(-1.0, 1.0, 1.0)
    mirror_tx.Translate(plane_x, 0.0, 0.0)

    mirror_filter = vtk.vtkTransformPolyDataFilter()
    mirror_filter.SetInputData(contra_poly)
    mirror_filter.SetTransform(mirror_tx)
    mirror_filter.Update()

    # Reverse triangle winding sense after negative scaling so normals remain outward
    reverse_sense = vtk.vtkReverseSense()
    reverse_sense.SetInputConnection(mirror_filter.GetOutputPort())
    reverse_sense.ReverseCellsOn()
    reverse_sense.ReverseNormalsOn()
    reverse_sense.Update()
    mirrored_contra_poly = reverse_sense.GetOutput()

    # Rigid-body ICP registration of mirrored contralateral surface -> affected surface
    icp = vtk.vtkIterativeClosestPointTransform()
    icp.SetSource(mirrored_contra_poly)
    icp.SetTarget(affected_poly)
    icp.GetLandmarkTransform().SetModeToRigidBody()
    icp.SetMaximumNumberOfIterations(int(icp_iterations))
    icp.StartByMatchingCentroidsOn()
    icp.CheckMeanDistanceOn()
    icp.SetMeanDistanceModeToRMS()
    icp.Modified()
    icp.Update()

    icp_filter = vtk.vtkTransformPolyDataFilter()
    icp_filter.SetInputData(mirrored_contra_poly)
    icp_filter.SetTransform(icp)
    icp_filter.Update()
    registered_contra_poly = icp_filter.GetOutput()

    if mirrored_output_mesh_path:
        os.makedirs(os.path.dirname(os.path.abspath(mirrored_output_mesh_path)), exist_ok=True)
        lower_m = mirrored_output_mesh_path.strip().lower()
        if lower_m.endswith(".stl"):
            writer = vtk.vtkSTLWriter()
            writer.SetFileTypeToBinary()
        else:
            writer = vtk.vtkPolyDataWriter()
            writer.SetFileTypeToBinary()
        writer.SetFileName(mirrored_output_mesh_path)
        writer.SetInputData(registered_contra_poly)
        writer.Write()

    # Pointwise closest unsigned Euclidean distances from affected surface to registered mirror
    dist_filter = vtk.vtkDistancePolyDataFilter()
    dist_filter.SetInputData(0, affected_poly)
    dist_filter.SetInputData(1, registered_contra_poly)
    dist_filter.SignedDistanceOff()
    dist_filter.Update()

    dist_poly = dist_filter.GetOutput()
    dist_arr = dist_poly.GetPointData().GetArray("Distance") or dist_poly.GetPointData().GetScalars()
    n_pts = int(dist_arr.GetNumberOfTuples()) if dist_arr else 0
    if not dist_arr or n_pts == 0:
        return {
            "status": "UNMEASURABLE_DISTANCE_EMPTY",
            "reason": "vtkDistancePolyDataFilter produced zero distance samples.",
        }

    sum_d = 0.0
    sum_d2 = 0.0
    max_d = 0.0
    dists: List[float] = []
    for i in range(n_pts):
        d = abs(float(dist_arr.GetTuple1(i)))
        dists.append(d)
        sum_d += d
        sum_d2 += d * d
        if d > max_d:
            max_d = d

    msd = sum_d / n_pts
    rmsd = math.sqrt(sum_d2 / n_pts)
    var = sum((d - msd) ** 2 for d in dists) / max(1, n_pts - 1)
    std_err = math.sqrt(var) / math.sqrt(n_pts)
    ci95 = [round(max(0.0, msd - 1.96 * std_err), 4), round(msd + 1.96 * std_err, 4)]

    return {
        "status": "SUCCESS",
        "plane_x_mm": round(plane_x, 4),
        "affected_side": side_norm,
        "sample_points": n_pts,
        "affected_vertices": int(affected_poly.GetNumberOfPoints()),
        "contralateral_vertices": int(contra_poly.GetNumberOfPoints()),
        "icp_mean_distance": round(float(icp.GetMeanDistance()), 6),
        "msd_mm": round(msd, 4),
        "rmsd_mm": round(rmsd, 4),
        "max_deviation_mm": round(max_d, 4),
        "std_error_mm": round(std_err, 6),
        "confidence_interval_95": ci95,
    }


def _read_vtk_or_stl_polydata(mesh_path: str) -> Any:
    import vtk  # type: ignore

    if mesh_path.strip().lower().endswith(".stl"):
        reader = vtk.vtkSTLReader()
    else:
        reader = vtk.vtkPolyDataReader()
    reader.SetFileName(mesh_path)
    reader.Update()
    return reader.GetOutput()


def run_mirror_distance_in_slicer(
    input_path: str,
    output_json_path: str,
    case_id: str,
    output_mesh_path: Optional[str] = None,
    mirrored_mesh_path: Optional[str] = None,
    lower_threshold_hu: float = 200.0,
    upper_threshold_hu: float = 3000.0,
    imaging_modality: str = "MULTI_DETECTOR_CT",
    anatomical_region: str = "MIDFACE_AND_ORBITS",
    scan_epoch: str = "POSTOPERATIVE_FOLLOWUP_6_MONTHS",
    affected_side: str = "left",
    midsagittal_x: Optional[float] = None,
    absent_contralateral: bool = False,
    patient_motion_artifact: bool = False,
    reconstruction_kernel: str = "UNKNOWN_PRE_HEADER_AUDIT",
    source_reference_id: str = "IMG-STUDY-LOCAL",
) -> Dict[str, Any]:
    """
    Runs full inspect -> surface extract -> contralateral mirror ICP -> schema-validated
    contract emission inside 3D Slicer.
    """
    if not CASE_ID_RE.match(case_id):
        raise ValueError(f"Invalid pseudonymous case_id '{case_id}'. Must match ^CASE-[A-Z0-9]{{4,12}}$.")
    if not is_supported_volume_input(input_path):
        raise ValueError(
            f"Unsupported imaging volume format '{os.path.basename(input_path)}'. Supported: {list(SUPPORTED_VOLUME_EXTENSIONS)}"
        )

    out_dir = os.path.dirname(os.path.abspath(output_json_path))
    mesh_path = output_mesh_path or os.path.join(out_dir, f"{os.path.basename(output_json_path)}.surface.stl")
    mirror_path = mirrored_mesh_path or os.path.join(out_dir, f"{os.path.basename(output_json_path)}.mirrored_mesh.stl")

    if not is_supported_mesh_output(mesh_path) or not is_supported_mesh_output(mirror_path):
        raise ValueError(f"Unsupported mesh extension. Supported: {list(SUPPORTED_MESH_EXTENSIONS)}")
    if os.path.abspath(input_path) in {
        os.path.abspath(output_json_path),
        os.path.abspath(mesh_path),
        os.path.abspath(mirror_path),
    }:
        raise ValueError("Output paths must never overwrite the source scan.")

    import slicer  # type: ignore

    # 1. Reuse inspect_ct_volume for non-destructive voxel geometry & HU audit
    inspect_res = inspect_volume_in_slicer(input_path, case_id)
    if inspect_res.get("execution_status") != "SUCCESS":
        raise RuntimeError(f"Volume inspection failed: {inspect_res.get('error_message')}")

    tech = inspect_res["technical_parameters"]
    audit = inspect_res["image_quality_audit"]
    direction_matrix = audit.get("direction_matrix")
    gantry_tilt = compute_direction_obliquity_deg(direction_matrix)
    slice_thickness = float(tech.get("slice_thickness_mm") or 0.0)
    scalar_range = audit.get("scalar_range_hu", [0.0, 0.0])

    unusable_codes: List[str] = []
    if absent_contralateral:
        unusable_codes.append("ABSENT_CONTRALATERAL_REFERENCE")
    if gantry_tilt > 0.5:
        unusable_codes.append("NON_ZERO_GANTRY_TILT")
    if slice_thickness > 1.0:
        unusable_codes.append("SLICE_THICKNESS_EXCEEDS_1MM")
    if patient_motion_artifact:
        unusable_codes.append("PATIENT_MOTION_BLUR")
    if audit.get("field_of_view_adequacy") != "COMPLETE_FACIAL_SKELETON":
        unusable_codes.append("TRUNCATED_ANATOMY")

    artifact_severity = "MILD_NON_OBSCURING" if float(scalar_range[1]) > 3095.0 else "NONE"
    limitations = [
        "Provisional automated 3D Slicer threshold segmentation and geometric mirroring; unconfirmed by clinician.",
        "Imaging pipeline outputs geometric measurements and quality audits ONLY; never emits outcome grades.",
    ]
    if float(scalar_range[1]) > 3095.0:
        limitations.append("Peak intensity exceeds 3095 HU; hardware streak/beam hardening may affect bone surface boundaries.")

    # 2. Reuse export_bone_surface to extract closed bone polydata cleanly
    usable_for_mirroring = len(unusable_codes) == 0
    metrics_res: Optional[Dict[str, Any]] = None
    if usable_for_mirroring:
        export_res = export_surface_in_slicer(
            input_path=input_path,
            output_mesh_path=mesh_path,
            case_id=case_id,
            lower_threshold_hu=lower_threshold_hu,
            upper_threshold_hu=upper_threshold_hu,
        )
        if export_res.get("execution_status") != "SUCCESS":
            usable_for_mirroring = False
            unusable_codes.append("SEVERE_METAL_STREAK")
            limitations.append(f"Surface extraction failed: {export_res.get('error_message')}")
        else:
            poly = _read_vtk_or_stl_polydata(mesh_path)
            metrics_res = compute_surface_mirror_metrics_vtk(
                poly_data=poly,
                affected_side=affected_side,
                midsagittal_x=midsagittal_x,
                mirrored_output_mesh_path=mirror_path,
            )
            if metrics_res.get("status") != "SUCCESS":
                usable_for_mirroring = False
                unusable_codes.append("ABSENT_CONTRALATERAL_REFERENCE")
                limitations.append(f"Mirror registration skipped: {metrics_res.get('reason')}")
            else:
                limitations.append(
                    f"Midsagittal reflection plane set at X={metrics_res['plane_x_mm']} mm (RAS); "
                    "requires clinician verification if head positioning was tilted."
                )

    if not unusable_codes:
        unusable_codes = ["NONE"]

    # Determine unmeasurable quality flag honestly when metrics could not be computed
    if not usable_for_mirroring or not metrics_res or metrics_res.get("status") != "SUCCESS":
        if "PATIENT_MOTION_BLUR" in unusable_codes:
            fail_qflag = "UNRELIABLE_MOTION"
        elif "ABSENT_CONTRALATERAL_REFERENCE" in unusable_codes:
            fail_qflag = "UNMEASURABLE_ABSENT_CONTRALATERAL"
        else:
            fail_qflag = "UNMEASURABLE_SEVERE_ARTIFACT"

        measurements = [
            {
                "measurement_id": "MEAS-MIRROR-RMSD-001",
                "construct": "SKELETAL_SURFACE_DISTANCE_RMSD",
                "anatomical_subsite": anatomical_region,
                "measurement_category": "ALGORITHMIC_SURFACE_REGISTRATION",
                "numerical_value": None,
                "unit": "MILLIMETERS",
                "method": "AUTOMATED_3D_MIRRORING_ICP",
                "reference_frame": "CONTRALATERAL_MIRRORED_SKELETON",
                "quality_flag": fail_qflag,
                "supporting_evidence_id": "CANON-RES-EVD-002",
            }
        ]
    else:
        qflag = "UNCERTAIN_BORDER_ARTIFACT" if artifact_severity != "NONE" else "VERIFIED_OPTIMAL"
        uncert = {
            "confidence_interval_95": metrics_res["confidence_interval_95"],
            "std_error": metrics_res["std_error_mm"],
        }
        measurements = [
            {
                "measurement_id": "MEAS-MIRROR-MSD-001",
                "construct": "SKELETAL_SURFACE_DISTANCE_MSD",
                "anatomical_subsite": f"{anatomical_region} ({affected_side})",
                "measurement_category": "ALGORITHMIC_SURFACE_REGISTRATION",
                "numerical_value": metrics_res["msd_mm"],
                "unit": "MILLIMETERS",
                "method": "AUTOMATED_3D_MIRRORING_ICP",
                "reference_frame": "CONTRALATERAL_MIRRORED_SKELETON",
                "uncertainty_margin": uncert,
                "quality_flag": qflag,
                "supporting_evidence_id": "CANON-RES-EVD-002",
            },
            {
                "measurement_id": "MEAS-MIRROR-RMSD-001",
                "construct": "SKELETAL_SURFACE_DISTANCE_RMSD",
                "anatomical_subsite": f"{anatomical_region} ({affected_side})",
                "measurement_category": "ALGORITHMIC_SURFACE_REGISTRATION",
                "numerical_value": metrics_res["rmsd_mm"],
                "unit": "MILLIMETERS",
                "method": "AUTOMATED_3D_MIRRORING_ICP",
                "reference_frame": "CONTRALATERAL_MIRRORED_SKELETON",
                "uncertainty_margin": uncert,
                "quality_flag": qflag,
                "supporting_evidence_id": "CANON-RES-EVD-002",
            },
            {
                "measurement_id": "MEAS-MIRROR-MAX-001",
                "construct": "MAXIMUM_SURFACE_DEVIATION",
                "anatomical_subsite": f"{anatomical_region} ({affected_side})",
                "measurement_category": "ALGORITHMIC_SURFACE_REGISTRATION",
                "numerical_value": metrics_res["max_deviation_mm"],
                "unit": "MILLIMETERS",
                "method": "AUTOMATED_3D_MIRRORING_ICP",
                "reference_frame": "CONTRALATERAL_MIRRORED_SKELETON",
                "uncertainty_margin": uncert,
                "quality_flag": qflag,
                "supporting_evidence_id": "CANON-RES-EVD-002",
            },
        ]

    # Non-PHI deterministic series hash
    series_seed = f"{case_id}:{os.path.basename(input_path)}:{audit.get('dimensions_xyz')}"
    series_hash = hashlib.sha256(series_seed.encode("utf-8")).hexdigest()

    raw_contract = {
        "pseudonymous_case_id": case_id,
        "imaging_modality": imaging_modality,
        "anatomical_regions_imaged": [anatomical_region],
        "study_metadata": {
            "scan_epoch": scan_epoch,
            "series_instance_hash": series_hash,
            "source_reference_id": source_reference_id,
        },
        "technical_parameters": {
            "slice_thickness_mm": slice_thickness,
            "reconstruction_kernel": reconstruction_kernel,
            "gantry_tilt_degrees": gantry_tilt,
            "voxel_size_xyz_mm": [float(v) for v in tech["voxel_size_xyz_mm"]],
        },
        "image_quality_audit": {
            "metal_hardware_artifact_severity": artifact_severity,
            "patient_motion_artifact_present": bool(patient_motion_artifact),
            "field_of_view_adequacy": audit["field_of_view_adequacy"],
            "usable_for_3d_mirroring": bool(usable_for_mirroring),
            "unusable_reason_codes": unusable_codes,
        },
        "measurements": measurements,
        "provenance": {
            "software_pipeline_name": "ADRAB-3D-Slicer-Worker",
            "pipeline_version": f"slicer-{getattr(slicer.app, 'applicationVersion', 'unknown')}",
            "model_identifier": None,
            "execution_timestamp": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        },
        "human_review_status": "AUTOMATED_EXTRACTION_UNCONFIRMED",
        "limitations_and_uncertainty": limitations,
    }

    adapter = ImagingPipelineAdapter()
    norm_res = adapter.validate_and_normalize(raw_contract)
    if norm_res.get("adapter_status") != "VALIDATED_AND_NORMALIZED":
        raise RuntimeError(f"Generated output failed ImagingPipelineAdapter validation: {norm_res.get('validation_errors')}")

    contract_payload = norm_res["contract_payload"]
    os.makedirs(out_dir, exist_ok=True)
    with open(output_json_path, "w", encoding="utf-8") as f:
        json.dump(contract_payload, f, indent=2)

    return contract_payload


def run_mirror_distance_pipeline(
    input_path: str,
    output_json_path: str,
    case_id: str,
    **kwargs: Any,
) -> Dict[str, Any]:
    """Coordinates mirror-distance execution inside Slicer, or emits explicit stub notice outside Slicer."""
    if not CASE_ID_RE.match(case_id):
        raise ValueError(f"Invalid pseudonymous case_id '{case_id}'. Must match ^CASE-[A-Z0-9]{{4,12}}$.")
    if not is_supported_volume_input(input_path):
        raise ValueError(
            f"Unsupported imaging volume format '{os.path.basename(input_path)}'. Supported: {list(SUPPORTED_VOLUME_EXTENSIONS)}"
        )
    if os.path.abspath(input_path) == os.path.abspath(output_json_path):
        raise ValueError("Destination output_json_path must not overwrite source input scan.")

    try:
        import slicer  # type: ignore  # noqa: F401
        return run_mirror_distance_in_slicer(
            input_path=input_path,
            output_json_path=output_json_path,
            case_id=case_id,
            **kwargs,
        )
    except ImportError:
        stub = {
            "execution_status": "ENVIRONMENT_INDEPENDENT_STUB",
            "environment_notice": "3D Slicer runtime is not active on this host. Script validated without fabricating measurements.",
            "pseudonymous_case_id": case_id,
            "source_volume_basename": os.path.basename(input_path),
            "script_name": "surface_mirror_distance.py",
            "human_review_status": "AUTOMATED_EXTRACTION_UNCONFIRMED",
            "limitations_and_uncertainty": [
                "Requires headless 3D Slicer runtime (local or Docker worker) to extract real ICP surface distances."
            ],
        }
        os.makedirs(os.path.dirname(os.path.abspath(output_json_path)), exist_ok=True)
        with open(output_json_path, "w", encoding="utf-8") as f:
            json.dump(stub, f, indent=2)
        return stub


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="ADRAB 3D Slicer Contralateral Surface Mirror Distance Pipeline")
    parser.add_argument("--input", "--input-volume", dest="input_path", required=True, help="Input CT/CBCT volume (.nrrd/.nii/.nii.gz/.dcm)")
    parser.add_argument("--output", "--output-json", dest="output_json", required=True, help="Output schema-compliant JSON path")
    parser.add_argument("--case-id", required=True, help="Pseudonymous Case ID (CASE-XXXX)")
    parser.add_argument("--output-mesh", default=None, help="Optional extracted bone surface path (.stl/.vtk)")
    parser.add_argument("--mirrored-mesh", default=None, help="Optional registered contralateral mirror mesh path (.stl/.vtk)")
    parser.add_argument("--reference-mode", default="CONTRALATERAL_MIRROR", choices=["CONTRALATERAL_MIRROR"])
    parser.add_argument("--affected-side", default="left", choices=["left", "right"])
    parser.add_argument("--lower-threshold", type=float, default=200.0)
    parser.add_argument("--upper-threshold", type=float, default=3000.0)
    parser.add_argument("--midsagittal-x", type=float, default=None)
    parser.add_argument("--modality", default="MULTI_DETECTOR_CT")
    parser.add_argument("--region", default="MIDFACE_AND_ORBITS")
    parser.add_argument("--scan-epoch", default="POSTOPERATIVE_FOLLOWUP_6_MONTHS")
    parser.add_argument("--absent-contralateral", action="store_true")
    parser.add_argument("--motion-artifact", action="store_true")
    args = parser.parse_args(argv)

    try:
        res = run_mirror_distance_pipeline(
            input_path=args.input_path,
            output_json_path=args.output_json,
            case_id=args.case_id,
            output_mesh_path=args.output_mesh,
            mirrored_mesh_path=args.mirrored_mesh,
            lower_threshold_hu=args.lower_threshold,
            upper_threshold_hu=args.upper_threshold,
            imaging_modality=args.modality,
            anatomical_region=args.region,
            scan_epoch=args.scan_epoch,
            affected_side=args.affected_side,
            midsagittal_x=args.midsagittal_x,
            absent_contralateral=args.absent_contralateral,
            patient_motion_artifact=args.motion_artifact,
        )
        if res.get("execution_status") not in (None, "ENVIRONMENT_INDEPENDENT_STUB") and "contract_version" not in res:
            sys.stderr.write("ERROR: Unexpected pipeline response.\n")
            return 1
        return 0
    except Exception as exc:
        sys.stderr.write(f"FATAL: Surface mirror distance pipeline error: {exc}\n")
        return 1


if __name__ == "__main__":
    sys.exit(main())
