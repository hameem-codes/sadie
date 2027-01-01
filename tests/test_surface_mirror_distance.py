"""
Unit & Integration Tests for Surface Mirror Distance Pipeline & Docker Worker Orchestrator
Phase 03 Step 02
"""

import os
import json
import gzip
import struct
import hashlib
import shutil
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

from scripts.slicer.inspect_ct_volume import run_inspection, is_supported_volume_input
from scripts.slicer.export_bone_surface import run_export_pipeline, is_supported_mesh_output
from scripts.slicer.surface_mirror_distance import (
    compute_direction_obliquity_deg,
    run_mirror_distance_pipeline,
)
from src.slicer_scripts import adrab_surface_mirror_distance
from src.imaging_pipeline_adapter import ImagingPipelineAdapter
from worker.run_scan_job import (
    redact_url,
    download_signed_scan,
    validate_against_schema,
    resolve_api_relative_url,
    map_epoch_to_contract,
    run_poll_worker,
)


def write_synthetic_nrrd_phantom(dest_path: str, asymmetric_shift_vox: int = 2) -> str:
    """
    Generates a genuine de-identified 3D binary NRRD CT phantom (96x96x110 voxels, 0.5mm isotropic)
    containing bilateral 'bone' blocks (HU=1000) in air (HU=-1000) with optional controlled asymmetry.
    """
    nx, ny, nz = 96, 96, 110
    data = bytearray()
    val_air = struct.pack("<h", -1000)
    val_bone = struct.pack("<h", 1000)

    for z in range(nz):
        z_in = 20 <= z <= 90
        for y in range(ny):
            y_in = 28 <= y <= 68
            for x in range(nx):
                # Right hemi-block (x in [58, 76]), Left hemi-block (shifted by asymmetric_shift_vox)
                right_bone = z_in and y_in and (58 <= x <= 76)
                left_bone = z_in and y_in and ((20 + asymmetric_shift_vox) <= x <= (38 + asymmetric_shift_vox))
                data.extend(val_bone if (right_bone or left_bone) else val_air)

    raw_bytes = gzip.compress(bytes(data))
    header = (
        "NRRD0004\n"
        "type: short\n"
        "dimension: 3\n"
        "space: right-anterior-superior\n"
        f"sizes: {nx} {ny} {nz}\n"
        "space directions: (0.5,0,0) (0,0.5,0) (0,0,0.5)\n"
        "kinds: domain domain domain\n"
        "endian: little\n"
        "encoding: gzip\n"
        "space origin: (-24,-24,-27.5)\n"
        "\n"
    ).encode("ascii")

    with open(dest_path, "wb") as f:
        f.write(header + raw_bytes)
    return dest_path


class TestSurfaceMirrorDistanceAndWorker(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.mkdtemp()
        self.adapter = ImagingPipelineAdapter()

    def tearDown(self):
        shutil.rmtree(self.temp_dir, ignore_errors=True)

    def test_supported_and_unsupported_formats(self):
        self.assertTrue(is_supported_volume_input("scan.nrrd"))
        self.assertTrue(is_supported_volume_input("scan.nii.gz"))
        self.assertTrue(is_supported_volume_input("slice.dcm"))
        self.assertFalse(is_supported_volume_input("model.ply"))
        self.assertFalse(is_supported_volume_input("video.mp4"))

        self.assertTrue(is_supported_mesh_output("out.stl"))
        self.assertTrue(is_supported_mesh_output("out.vtk"))
        self.assertFalse(is_supported_mesh_output("out.ply"))

        out_json = os.path.join(self.temp_dir, "bad.json")
        with self.assertRaises(ValueError):
            run_inspection("unsupported.mp4", out_json, "CASE-SYN01")
        with self.assertRaises(ValueError):
            run_mirror_distance_pipeline("unsupported.ply", out_json, "CASE-SYN01")
        with self.assertRaises(ValueError):
            run_export_pipeline("scan.nrrd", os.path.join(self.temp_dir, "bad.ply"), out_json, "CASE-SYN01")

    def test_direction_obliquity_calculation(self):
        ortho = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]]
        self.assertAlmostEqual(compute_direction_obliquity_deg(ortho), 0.0, places=4)

        # ~10 degree gantry tilt around X axis
        import math
        rad = math.radians(10.0)
        tilted = [[1.0, 0.0, 0.0], [0.0, math.cos(rad), -math.sin(rad)], [0.0, math.sin(rad), math.cos(rad)]]
        self.assertAlmostEqual(compute_direction_obliquity_deg(tilted), 10.0, places=2)

    def test_mirror_distance_wrapper_and_adapter_spec_alignment(self):
        spec = self.adapter.generate_slicer_cli_invocation_spec("scan.nrrd", "out.json", "CASE-SYN01")
        self.assertTrue(spec["environment_status"]["script_implemented"])
        self.assertTrue(any(p.endswith(".stl") for p in spec["expected_outputs"]))

        out_json = os.path.join(self.temp_dir, "mirror_stub.json")
        res = adrab_surface_mirror_distance.run_mirror_distance_pipeline(
            input_path="synthetic_ct.nrrd",
            output_json_path=out_json,
            case_id="CASE-SYN01",
        )
        self.assertTrue(os.path.exists(out_json))
        self.assertEqual(res["pseudonymous_case_id"], "CASE-SYN01")
        self.assertEqual(res["human_review_status"], "AUTOMATED_EXTRACTION_UNCONFIRMED")
        prohibited = {"final_grade", "outcome_score", "pass_fail_status", "surgical_success"}
        self.assertFalse(bool(prohibited.intersection(res.keys())))

    def test_worker_signed_url_redaction_and_sha256_verification(self):
        redacted = redact_url("https://mock.supabase.co/storage/v1/object/sign/case-files/scan.nrrd?token=SUPER_SECRET_TOKEN")
        self.assertNotIn("SUPER_SECRET_TOKEN", redacted)
        self.assertNotIn("?", redacted)
        self.assertTrue(redacted.endswith("/scan.nrrd"))

        phantom_path = write_synthetic_nrrd_phantom(os.path.join(self.temp_dir, "phantom.nrrd"))
        with open(phantom_path, "rb") as f:
            payload = f.read()
        expected_sha = hashlib.sha256(payload).hexdigest()

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

            def log_message(self, *args):
                pass

        srv = HTTPServer(("127.0.0.1", 0), Handler)
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            url = f"http://127.0.0.1:{srv.server_port}/scan.nrrd?token=TEMP_TOKEN"
            dl_dest = os.path.join(self.temp_dir, "downloaded.nrrd")
            meta = download_signed_scan(url, dl_dest, expected_sha256=expected_sha)
            self.assertEqual(meta["sha256"], expected_sha)
            self.assertNotIn("TEMP_TOKEN", meta["source_redacted"])

            with self.assertRaises(ValueError):
                download_signed_scan(url, dl_dest, expected_sha256="0" * 64)
        finally:
            srv.shutdown()
            srv.server_close()

    def test_schema_validation_passes_valid_and_rejects_grades(self):
        valid_payload = {
            "pseudonymous_case_id": "CASE-SYN01",
            "imaging_modality": "MULTI_DETECTOR_CT",
            "anatomical_regions_imaged": ["MIDFACE_AND_ORBITS"],
            "study_metadata": {
                "scan_epoch": "POSTOPERATIVE_FOLLOWUP_6_MONTHS",
                "series_instance_hash": "a" * 64,
                "source_reference_id": "IMG-STUDY-TEST",
            },
            "technical_parameters": {
                "slice_thickness_mm": 0.5,
                "reconstruction_kernel": "BONE",
                "gantry_tilt_degrees": 0.0,
                "voxel_size_xyz_mm": [0.5, 0.5, 0.5],
            },
            "image_quality_audit": {
                "metal_hardware_artifact_severity": "NONE",
                "patient_motion_artifact_present": False,
                "field_of_view_adequacy": "COMPLETE_FACIAL_SKELETON",
                "usable_for_3d_mirroring": True,
                "unusable_reason_codes": ["NONE"],
            },
            "measurements": [
                {
                    "measurement_id": "MEAS-MIRROR-RMSD-001",
                    "construct": "SKELETAL_SURFACE_DISTANCE_RMSD",
                    "anatomical_subsite": "MIDFACE_AND_ORBITS (left)",
                    "measurement_category": "ALGORITHMIC_SURFACE_REGISTRATION",
                    "numerical_value": 0.65,
                    "unit": "MILLIMETERS",
                    "method": "AUTOMATED_3D_MIRRORING_ICP",
                    "reference_frame": "CONTRALATERAL_MIRRORED_SKELETON",
                    "uncertainty_margin": {"confidence_interval_95": [0.60, 0.70], "std_error": 0.025},
                    "quality_flag": "VERIFIED_OPTIMAL",
                    "supporting_evidence_id": "CANON-RES-EVD-002",
                }
            ],
            "provenance": {
                "software_pipeline_name": "ADRAB-3D-Slicer-Worker",
                "pipeline_version": "slicer-5.12.4",
                "model_identifier": None,
                "execution_timestamp": "2026-12-28T00:00:00Z",
            },
            "human_review_status": "AUTOMATED_EXTRACTION_UNCONFIRMED",
            "limitations_and_uncertainty": ["Provisional automated extraction."],
        }
        validate_against_schema(valid_payload)

        leaked = dict(valid_payload)
        leaked["final_grade"] = "PASS"
        with self.assertRaises(ValueError):
            validate_against_schema(leaked)

    def test_pull_worker_helpers_and_empty_claim(self):
        self.assertEqual(
            resolve_api_relative_url("http://127.0.0.1:3000/api", "/api/cases/c1/files/f1/download?token=abc"),
            "http://127.0.0.1:3000/api/cases/c1/files/f1/download?token=abc",
        )
        self.assertEqual(
            resolve_api_relative_url("http://127.0.0.1:3000/api", "https://cdn.example/x.nrrd?sig=1"),
            "https://cdn.example/x.nrrd?sig=1",
        )
        self.assertEqual(map_epoch_to_contract("pre_op"), "PREOPERATIVE_BASELINE")
        self.assertEqual(map_epoch_to_contract("post_op"), "POSTOPERATIVE_FOLLOWUP_6_MONTHS")

        observed_auth = []

        class _MockClaimHandler(BaseHTTPRequestHandler):
            def do_POST(self):
                observed_auth.append(self.headers.get("Authorization"))
                body = json.dumps({"success": True, "data": None, "meta": {"available": False}}).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, format, *args):
                return

        srv = HTTPServer(("127.0.0.1", 0), _MockClaimHandler)
        port = srv.server_address[1]
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            rc = run_poll_worker(
                api_base_url=f"http://127.0.0.1:{port}/api",
                worker_secret="secret-worker-token",
                worker_id="unit-worker-1",
                poll_loop=False,
            )
            self.assertEqual(rc, 0)
            self.assertEqual(observed_auth, ["Bearer secret-worker-token"])
        finally:
            srv.shutdown()
            srv.server_close()


if __name__ == "__main__":
    unittest.main()
