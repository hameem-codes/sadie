#!/usr/bin/env python3
"""
ADRAB / SADIE — Headless Container Scanner Worker Entrypoint
Phase 03 Step 02 Implementation

Orchestrates isolated imaging evidence extraction inside the headless 3D Slicer
worker container:
- Supports local scan paths or time-limited signed HTTPS download URLs (never logs query tokens).
- Verifies SHA-256 digest when --expected-sha256 is supplied.
- Delegates volume inspection, provisional bone segmentation, and ICP mirror
  distance metrics to scripts/slicer/* via scripts/slicer/slicer_launcher.py.
- Validates generated mirror-distance contract against schemas/imaging_evidence_output.schema.json.
- Cleans up temporary scratch downloads unconditionally.
"""

import os
import sys
import re
import time
import json
import shutil
import socket
import hashlib
import tempfile
import argparse
import urllib.request
import urllib.error
from urllib.parse import urlparse, urlunparse
from typing import Dict, Any, List, Optional

_REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

from scripts.slicer.slicer_launcher import (
    find_slicer_executable,
    verify_slicer_environment,
    run_slicer_script,
)
from scripts.slicer.inspect_ct_volume import is_supported_volume_input, SUPPORTED_VOLUME_EXTENSIONS
from src.imaging_pipeline_adapter import ImagingPipelineAdapter

CASE_ID_RE = re.compile(r"^CASE-[A-Z0-9]{4,12}$")


def redact_url(raw_url: str) -> str:
    """Strips query tokens and userinfo from a signed URL before logging or reporting."""
    parsed = urlparse(raw_url)
    return urlunparse((parsed.scheme, parsed.hostname or "", parsed.path, "", "", ""))


def download_signed_scan(
    signed_url: str,
    dest_path: str,
    expected_sha256: Optional[str] = None,
    timeout_sec: int = 120,
) -> Dict[str, Any]:
    """Downloads a scan via signed URL into ephemeral scratch storage and checks SHA-256."""
    parsed = urlparse(signed_url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError(f"Unsupported download URL scheme: '{parsed.scheme}'")

    req = urllib.request.Request(signed_url, method="GET")
    hasher = hashlib.sha256()
    total_bytes = 0

    with urllib.request.urlopen(req, timeout=timeout_sec) as resp, open(dest_path, "wb") as out_f:
        while True:
            chunk = resp.read(1024 * 1024)
            if not chunk:
                break
            out_f.write(chunk)
            hasher.update(chunk)
            total_bytes += len(chunk)

    actual_sha256 = hasher.hexdigest().lower()
    if expected_sha256 and actual_sha256 != expected_sha256.strip().lower():
        raise ValueError(
            f"Downloaded scan SHA-256 mismatch for {redact_url(signed_url)}: "
            f"expected {expected_sha256.strip().lower()}, got {actual_sha256}."
        )

    return {
        "source_redacted": redact_url(signed_url),
        "bytes_downloaded": total_bytes,
        "sha256": actual_sha256,
    }


def validate_against_schema(payload: Dict[str, Any], schema_path: Optional[str] = None) -> None:
    """Validates normalized imaging contract JSON using ImagingPipelineAdapter and jsonschema."""
    adapter = ImagingPipelineAdapter(schema_file=schema_path)
    norm = adapter.validate_and_normalize(payload)
    if norm.get("adapter_status") != "VALIDATED_AND_NORMALIZED":
        raise ValueError(f"ImagingPipelineAdapter rejected output: {norm.get('validation_errors')}")

    target_schema = schema_path or os.path.join(_REPO_ROOT, "schemas", "imaging_evidence_output.schema.json")
    try:
        import jsonschema  # type: ignore

        with open(target_schema, "r", encoding="utf-8") as sf:
            schema = json.load(sf)
        jsonschema.validate(instance=norm["contract_payload"], schema=schema)
    except ImportError:
        pass


def resolve_api_relative_url(api_base_url: str, target_url: str) -> str:
    """Resolves a server-returned relative /api/... path against the API origin."""
    if not target_url:
        raise ValueError("Empty target URL")
    if target_url.startswith(("http://", "https://")):
        return target_url
    parsed = urlparse(api_base_url)
    origin = f"{parsed.scheme}://{parsed.netloc}"
    if target_url.startswith("/"):
        return f"{origin}{target_url}"
    return f"{origin}/{target_url}"


def api_json_request(
    url: str,
    method: str,
    bearer_token: str,
    payload: Optional[Dict[str, Any]] = None,
    timeout_sec: int = 30,
) -> Dict[str, Any]:
    """Executes an authenticated JSON request to the backend API with bearer credentials."""
    headers = {
        "Authorization": f"Bearer {bearer_token}",
        "Accept": "application/json",
    }
    data_bytes = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        data_bytes = json.dumps(payload).encode("utf-8")

    req = urllib.request.Request(url, data=data_bytes, headers=headers, method=method.upper())
    try:
        with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as err:
        err_body = ""
        try:
            err_body = err.read().decode("utf-8", errors="replace")
        except Exception:
            pass
        raise RuntimeError(f"HTTP {err.code} on {redact_url(url)}: {err_body[:300]}") from err


def upload_derived_mesh(
    upload_url: str,
    local_file_path: str,
    mime_type: str = "model/stl",
    timeout_sec: int = 120,
) -> Dict[str, Any]:
    """Uploads a derived .stl/.vtk file to a short-lived signed PUT URL and returns SHA-256 + bytes."""
    with open(local_file_path, "rb") as f:
        data_bytes = f.read()

    sha256_hex = hashlib.sha256(data_bytes).hexdigest().lower()
    req = urllib.request.Request(
        upload_url,
        data=data_bytes,
        headers={
            "Content-Type": mime_type,
            "Content-Length": str(len(data_bytes)),
        },
        method="PUT",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
            if resp.status < 200 or resp.status >= 300:
                raise RuntimeError(f"Derived upload returned HTTP {resp.status} for {redact_url(upload_url)}")
    except urllib.error.HTTPError as err:
        raise RuntimeError(f"Derived upload HTTP {err.code} for {redact_url(upload_url)}") from err

    return {
        "actualSizeBytes": len(data_bytes),
        "sha256": sha256_hex,
    }


def map_epoch_to_contract(scan_epoch: Optional[str]) -> str:
    """Maps job scan_epoch into schemas/imaging_evidence_output.schema.json enum."""
    normalized = (scan_epoch or "post_op").strip().lower()
    if normalized in ("pre_op", "baseline"):
        return "PREOPERATIVE_BASELINE"
    return "POSTOPERATIVE_FOLLOWUP_6_MONTHS"


def execute_worker_job(
    mode: str,
    case_id: str,
    output_dir: str,
    input_path: Optional[str] = None,
    signed_url: Optional[str] = None,
    expected_sha256: Optional[str] = None,
    filename_hint: Optional[str] = None,
    affected_side: str = "left",
    lower_threshold: float = 200.0,
    upper_threshold: float = 3000.0,
    scan_epoch: str = "POSTOPERATIVE_FOLLOWUP_6_MONTHS",
    absent_contralateral: bool = False,
    motion_artifact: bool = False,
    slicer_exe: Optional[str] = None,
    timeout_sec: int = 180,
) -> Dict[str, Any]:
    """Executes one isolated headless Slicer scan-processing job and returns structured status."""
    if not CASE_ID_RE.match(case_id):
        raise ValueError(f"Invalid pseudonymous case_id '{case_id}'. Must match ^CASE-[A-Z0-9]{{4,12}}$.")

    if bool(input_path) == bool(signed_url):
        raise ValueError("Specify exactly one of --input or --signed-url.")

    slicer_bin = find_slicer_executable(slicer_exe)
    if not slicer_bin:
        return {
            "status": "MISSING_SLICER",
            "message": "3D Slicer executable not found inside worker environment.",
        }

    os.makedirs(output_dir, exist_ok=True)
    scratch_dir = tempfile.mkdtemp(prefix="sadie_worker_")
    local_input = input_path

    try:
        if signed_url:
            inferred_name = filename_hint or os.path.basename(urlparse(signed_url).path) or "scan.nrrd"
            if not is_supported_volume_input(inferred_name):
                raise ValueError(
                    f"Unsupported signed download volume format '{inferred_name}'. "
                    f"Supported: {list(SUPPORTED_VOLUME_EXTENSIONS)}"
                )
            local_input = os.path.join(scratch_dir, os.path.basename(inferred_name))
            download_signed_scan(signed_url, local_input, expected_sha256=expected_sha256)
        else:
            assert local_input is not None
            if not os.path.exists(local_input):
                raise FileNotFoundError(f"Input volume not found: {local_input}")
            if not is_supported_volume_input(local_input):
                raise ValueError(
                    f"Unsupported volume format '{os.path.basename(local_input)}'. "
                    f"Supported: {list(SUPPORTED_VOLUME_EXTENSIONS)}"
                )

        out_mesh: Optional[str] = None
        out_mirror: Optional[str] = None

        if mode == "inspect":
            script = os.path.join(_REPO_ROOT, "scripts", "slicer", "inspect_ct_volume.py")
            out_json = os.path.join(output_dir, f"{case_id}_inspect.json")
            args = ["--input", local_input, "--output", out_json, "--case-id", case_id]
        elif mode == "export_surface":
            script = os.path.join(_REPO_ROOT, "scripts", "slicer", "export_bone_surface.py")
            out_json = os.path.join(output_dir, f"{case_id}_surface_meta.json")
            out_mesh = os.path.join(output_dir, f"{case_id}_bone_surface.stl")
            args = [
                "--input", local_input,
                "--output-mesh", out_mesh,
                "--output-meta", out_json,
                "--case-id", case_id,
                "--lower-threshold", str(lower_threshold),
                "--upper-threshold", str(upper_threshold),
            ]
        elif mode == "mirror_distance":
            script = os.path.join(_REPO_ROOT, "scripts", "slicer", "surface_mirror_distance.py")
            out_json = os.path.join(output_dir, f"{case_id}_imaging_evidence.json")
            out_mesh = os.path.join(output_dir, f"{case_id}_surface.stl")
            out_mirror = os.path.join(output_dir, f"{case_id}_mirrored_mesh.stl")
            args = [
                "--input", local_input,
                "--output", out_json,
                "--output-mesh", out_mesh,
                "--mirrored-mesh", out_mirror,
                "--case-id", case_id,
                "--affected-side", affected_side,
                "--lower-threshold", str(lower_threshold),
                "--upper-threshold", str(upper_threshold),
                "--scan-epoch", scan_epoch,
            ]
            if absent_contralateral:
                args.append("--absent-contralateral")
            if motion_artifact:
                args.append("--motion-artifact")
        else:
            raise ValueError(f"Unsupported worker mode '{mode}'.")

        run_res = run_slicer_script(slicer_bin, script, args, timeout_sec=timeout_sec)
        if run_res["returncode"] != 0:
            return {
                "status": "FAILED",
                "execution_status": run_res["execution_status"],
                "returncode": run_res["returncode"],
                "stderr": run_res["stderr"],
            }

        with open(out_json, "r", encoding="utf-8") as f:
            emitted = json.load(f)

        if mode == "mirror_distance":
            validate_against_schema(emitted)

        return {
            "status": "SUCCEEDED",
            "mode": mode,
            "case_id": case_id,
            "output_json": out_json,
            "output_mesh": out_mesh if (out_mesh and os.path.isfile(out_mesh)) else None,
            "mirrored_mesh": out_mirror if (out_mirror and os.path.isfile(out_mirror)) else None,
            "result": emitted,
        }
    finally:
        shutil.rmtree(scratch_dir, ignore_errors=True)


def process_claimed_job(
    api_base_url: str,
    claimed: Dict[str, Any],
    slicer_exe: Optional[str] = None,
) -> Dict[str, Any]:
    """Executes one backend-claimed job and reports schema-validated evidence or failure via scoped callback token."""
    job = claimed["job"]
    case_id = job["caseId"]
    job_id = job["id"]
    attempt_count = job.get("attemptCount", 1)
    pseudonymous_case_id = claimed["pseudonymousCaseId"]
    callback_token = claimed["callbackToken"]
    source_dl = claimed["sourceDownload"]
    derived_targets = claimed.get("derivedUploads") or {}

    mode_map = {
        "inspect_ct_volume": "inspect",
        "export_bone_surface": "export_surface",
        "surface_mirror_distance": "mirror_distance",
    }
    mode = mode_map.get(job["jobType"])
    if not mode:
        fail_url = f"{api_base_url.rstrip('/')}/cases/{case_id}/imaging/jobs/{job_id}/fail"
        api_json_request(
            fail_url,
            "POST",
            callback_token,
            {
                "attemptCount": attempt_count,
                "errorCode": "UNSUPPORTED_JOB_TYPE",
                "errorMessage": f"Unsupported jobType: {job.get('jobType')}",
            },
        )
        return {"status": "FAILED", "jobId": job_id}

    job_output_dir = tempfile.mkdtemp(prefix=f"sadie_job_{job_id[:8]}_")
    params = job.get("parameters") or {}
    download_url = resolve_api_relative_url(api_base_url, source_dl["url"])

    try:
        exec_res = execute_worker_job(
            mode=mode,
            case_id=pseudonymous_case_id,
            output_dir=job_output_dir,
            signed_url=download_url,
            expected_sha256=source_dl.get("sha256") or None,
            filename_hint=source_dl.get("filename"),
            affected_side=params.get("affectedSide", "left"),
            lower_threshold=float(params.get("lowerThresholdHu", 200.0)),
            upper_threshold=float(params.get("upperThresholdHu", 3000.0)),
            scan_epoch=map_epoch_to_contract(job.get("scanEpoch")),
            absent_contralateral=bool(params.get("absentContralateral", False)),
            motion_artifact=bool(params.get("motionArtifact", False)),
            slicer_exe=slicer_exe,
        )

        if exec_res.get("status") != "SUCCEEDED":
            fail_url = f"{api_base_url.rstrip('/')}/cases/{case_id}/imaging/jobs/{job_id}/fail"
            api_json_request(
                fail_url,
                "POST",
                callback_token,
                {
                    "attemptCount": attempt_count,
                    "errorCode": exec_res.get("execution_status", "SLICER_FAILED"),
                    "errorMessage": (exec_res.get("stderr") or exec_res.get("message") or "Slicer execution failed")[:480],
                },
            )
            return {"status": "FAILED", "jobId": job_id, "detail": exec_res}

        uploaded_refs: Dict[str, Any] = {}
        out_mesh_path = exec_res.get("output_mesh")
        if out_mesh_path and derived_targets.get("outputMesh"):
            target = derived_targets["outputMesh"]
            put_url = resolve_api_relative_url(api_base_url, target["uploadUrl"])
            up_meta = upload_derived_mesh(put_url, out_mesh_path, mime_type=target.get("mimeType", "model/stl"))
            uploaded_refs["outputMesh"] = {
                "sessionId": target["sessionId"],
                **up_meta,
            }

        mirrored_path = exec_res.get("mirrored_mesh")
        if mirrored_path and derived_targets.get("mirroredMesh"):
            target = derived_targets["mirroredMesh"]
            put_url = resolve_api_relative_url(api_base_url, target["uploadUrl"])
            up_meta = upload_derived_mesh(put_url, mirrored_path, mime_type=target.get("mimeType", "model/stl"))
            uploaded_refs["mirroredMesh"] = {
                "sessionId": target["sessionId"],
                **up_meta,
            }

        contract = exec_res["result"]
        pipeline_version = (contract.get("provenance") or {}).get("pipeline_version", "slicer-5.12.4")

        complete_url = f"{api_base_url.rstrip('/')}/cases/{case_id}/imaging/jobs/{job_id}/complete"
        complete_resp = api_json_request(
            complete_url,
            "POST",
            callback_token,
            {
                "attemptCount": attempt_count,
                "workerPipelineVersion": pipeline_version,
                "resultContract": contract,
                "derivedUploads": uploaded_refs,
            },
        )
        return {"status": "SUCCEEDED", "jobId": job_id, "apiResponse": complete_resp.get("data")}
    except Exception as exc:
        fail_url = f"{api_base_url.rstrip('/')}/cases/{case_id}/imaging/jobs/{job_id}/fail"
        try:
            api_json_request(
                fail_url,
                "POST",
                callback_token,
                {
                    "attemptCount": attempt_count,
                    "errorCode": "WORKER_EXCEPTION",
                    "errorMessage": str(exc)[:480],
                },
            )
        except Exception:
            pass
        return {"status": "FAILED", "jobId": job_id, "error": str(exc)}
    finally:
        shutil.rmtree(job_output_dir, ignore_errors=True)


def run_poll_worker(
    api_base_url: str,
    worker_secret: str,
    worker_id: str,
    poll_loop: bool = False,
    poll_interval_sec: int = 5,
    case_id: Optional[str] = None,
    job_id: Optional[str] = None,
    slicer_exe: Optional[str] = None,
) -> int:
    """Polls backend /api/imaging/worker/claim and executes claimed jobs."""
    claim_url = f"{api_base_url.rstrip('/')}/imaging/worker/claim"
    while True:
        resp = api_json_request(
            claim_url,
            "POST",
            worker_secret,
            {
                "workerId": worker_id,
                "caseId": case_id,
                "jobId": job_id,
            },
        )
        claimed = resp.get("data")
        if not claimed:
            if not poll_loop:
                print(json.dumps({"status": "NO_QUEUED_JOBS", "workerId": worker_id}, indent=2))
                return 0
            time.sleep(max(1, poll_interval_sec))
            continue

        result = process_claimed_job(api_base_url, claimed, slicer_exe=slicer_exe)
        print(json.dumps(result, indent=2))
        if not poll_loop:
            return 0 if result.get("status") == "SUCCEEDED" else 1


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="ADRAB Headless Docker 3D Slicer Worker")
    parser.add_argument("--check-environment", action="store_true")
    parser.add_argument("--poll-once", action="store_true")
    parser.add_argument("--poll-loop", action="store_true")
    parser.add_argument("--poll-interval", type=int, default=5)
    parser.add_argument("--api-base-url", default=os.environ.get("SADIE_API_BASE_URL"))
    parser.add_argument("--worker-secret-env", default="IMAGING_WORKER_SECRET")
    parser.add_argument("--worker-id", default=os.environ.get("SADIE_WORKER_ID") or socket.gethostname())
    parser.add_argument("--job-id", default=None)
    parser.add_argument("--mode", default="mirror_distance", choices=["inspect", "export_surface", "mirror_distance"])
    parser.add_argument("--case-id", default=None)
    parser.add_argument("--input", default=None)
    parser.add_argument("--signed-url", default=None)
    parser.add_argument("--expected-sha256", default=None)
    parser.add_argument("--filename-hint", default=None)
    parser.add_argument("--output-dir", default="/data/output")
    parser.add_argument("--affected-side", default="left", choices=["left", "right"])
    parser.add_argument("--lower-threshold", type=float, default=200.0)
    parser.add_argument("--upper-threshold", type=float, default=3000.0)
    parser.add_argument("--slicer-exe", default=None)
    args = parser.parse_args(argv)

    if args.check_environment:
        slicer_bin = find_slicer_executable(args.slicer_exe)
        if not slicer_bin:
            print(json.dumps({"status": "MISSING_SLICER"}, indent=2))
            return 1
        diag = verify_slicer_environment(slicer_bin)
        print(json.dumps(diag, indent=2))
        return 0 if diag.get("status") == "READY" else 1

    if args.poll_once or args.poll_loop:
        if not args.api_base_url:
            sys.stderr.write("ERROR: --api-base-url (or SADIE_API_BASE_URL) is required in poll mode.\n")
            return 1
        worker_secret = os.environ.get(args.worker_secret_env, "").strip()
        if not worker_secret:
            sys.stderr.write(f"ERROR: Environment variable {args.worker_secret_env} must be set.\n")
            return 1
        return run_poll_worker(
            api_base_url=args.api_base_url,
            worker_secret=worker_secret,
            worker_id=args.worker_id,
            poll_loop=args.poll_loop,
            poll_interval_sec=args.poll_interval,
            case_id=args.case_id,
            job_id=args.job_id,
            slicer_exe=args.slicer_exe,
        )

    if not args.case_id:
        sys.stderr.write("ERROR: --case-id is required unless --check-environment or --poll-once is set.\n")
        return 1

    try:
        res = execute_worker_job(
            mode=args.mode,
            case_id=args.case_id,
            output_dir=args.output_dir,
            input_path=args.input,
            signed_url=args.signed_url,
            expected_sha256=args.expected_sha256,
            filename_hint=args.filename_hint,
            affected_side=args.affected_side,
            lower_threshold=args.lower_threshold,
            upper_threshold=args.upper_threshold,
            slicer_exe=args.slicer_exe,
        )
        print(json.dumps(res, indent=2))
        return 0 if res.get("status") == "SUCCEEDED" else 1
    except Exception as exc:
        sys.stderr.write(f"FATAL: Worker job error: {exc}\n")
        return 1


if __name__ == "__main__":
    sys.exit(main())
