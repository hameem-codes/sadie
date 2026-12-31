"""
Surgical Complexity Evaluator for Maxillofacial Fracture Surgery
ADRAB System — Surgical Complexity Scoring Engine

Evaluates the extent and technical complexity of maxillofacial surgery performed
based on candidate rubric specification SURGICAL-COMPLEXITY-v1.0.

SCIENTIFIC & CLINICAL GUARDRAILS:
1. Software prototype only; NOT a clinically validated medical device.
2. Evaluates the 9 complexity criteria independently; refuses to output an unvalidated
   single composite number, linear weighting sum, or arbitrary letter grade.
3. Missing or unrecorded data is NEVER silently treated as zero or normal.
4. Postoperative success or failure (good recovery vs late infection) NEVER defines surgical complexity.
5. Incomplete, conflicting, or unparseable cases return an explicit INSUFFICIENT_DATA or
   HUMAN_REVIEW_REQUIRED result status.
6. Output is strictly deterministic and free of non-deterministic timestamps or network dependencies.
"""

import os
import csv
import json
import re
import copy
from typing import Dict, Any, List, Optional

# Status constants for complexity criteria and overall profile
STATUS_ASSESSABLE = "ASSESSABLE"
STATUS_INSUFFICIENT_DATA = "INSUFFICIENT_DATA"
STATUS_CONFLICTING_EVIDENCE = "CONFLICTING_EVIDENCE"
STATUS_HUMAN_REVIEW_REQUIRED = "HUMAN_REVIEW_REQUIRED"
STATUS_NOT_APPLICABLE = "NOT_APPLICABLE"

VALID_CRITERION_STATUSES = {
    STATUS_ASSESSABLE,
    STATUS_INSUFFICIENT_DATA,
    STATUS_CONFLICTING_EVIDENCE,
    STATUS_HUMAN_REVIEW_REQUIRED,
    STATUS_NOT_APPLICABLE,
}

RUBRIC_VERSION = "SURGICAL-COMPLEXITY-v1.0"

# Canonical enum definitions based on rubric & schema
VALID_SEVERITIES = {
    "UNDISPLACED_SIMPLE",
    "DISPLACED_NON_COMMINUTED",
    "COMMINUTED_SEGMENTAL",
    "HIGH_ENERGY_CRUSH_BONE_LOSS",
    "DEFECT_OR_AVULSION",
    "UNSPECIFIED_OR_UNDOCUMENTED",
}

VALID_REDUCTIONS = {
    "CLOSED_MANUAL_OR_TRACTION_ONLY",
    "OPEN_DIRECT_ANATOMIC_SIMPLE",
    "OPEN_MULTIAXIAL_DIFFICULT_TRACTION",
    "OPEN_COMMINUTED_REASSEMBLY_PUZZLE",
    "COMPUTER_ASSISTED_NAVIGATION_OR_PSI",
    "NOT_APPLICABLE_CONSERVATIVE",
    "UNDOCUMENTED",
}

VALID_PROCEDURES = {
    "CLOSED_REDUCTION_IMF",
    "OPEN_REDUCTION_INTERNAL_FIXATION",
    "INTERNAL_ORBITAL_RECONSTRUCTION_MESH",
    "INTERNAL_ORBITAL_RECONSTRUCTION_PSI",
    "AUTOLOGOUS_BONE_GRAFTING",
    "ALLOPLASTIC_BONE_SUBSTITUTE_GRAFTING",
    "FRONTAL_SINUS_OBLITERATION_OR_CRANIALIZATION",
    "CANTHOPEXY_MEDIAL_OR_LATERAL",
    "INTERMAXILLARY_FIXATION_APPLICATION",
    "TRACHEOSTOMY_SURGICAL",
    "CORONOIDECTOMY_FOR_IMPINGEMENT",
    "TOOTH_EXTRACTION_IN_FRACTURE_LINE",
}

VALID_APPROACHES = {
    "CORONAL_BICORONAL",
    "SUBCILIARY_TRANSCUTANEOUS",
    "TRANSCONJUNCTIVAL_RETROSEPTAL_PRESEPTAL",
    "SUBTARSAL_INFRAORBITAL",
    "MAXILLARY_VESTIBULAR_GINGIVOBUCCAL",
    "MANDIBULAR_VESTIBULAR_INTRAORAL",
    "RISDON_SUBMANDIBULAR",
    "RETROMANDIBULAR",
    "PREAURICULAR_ENDRUM",
    "LOCAL_LACERATION_EXISTING",
    "PERCUTANEOUS_TROCAR",
}

VALID_COMPLICATIONS = {
    "SIGNIFICANT_HAEMORRHAGE_INTERNAL_MAXILLARY_OR_ETHMOIDAL",
    "DURAL_TEAR_CSF_LEAK",
    "ORBITAL_APEX_SYNDROME_OR_RETROBULBAR_TENSION",
    "FACIAL_NERVE_BRANCH_TRANSECTION",
    "AIRWAY_COMPROMISE_DIFFICULT_INTUBATION",
    "INSTRUMENT_OR_HARDWARE_FAILURE_IN_SITU",
    "CARDIAC_OR_ANAESTHETIC_INSTABILITY",
    "NONE_DOCUMENTED",
}

# Clinical Synonym Normalization Dictionaries
SYNONYMS_PROCEDURES = {
    "orif": "OPEN_REDUCTION_INTERNAL_FIXATION",
    "open reduction internal fixation": "OPEN_REDUCTION_INTERNAL_FIXATION",
    "open reduction and internal fixation": "OPEN_REDUCTION_INTERNAL_FIXATION",
    "open reduction": "OPEN_REDUCTION_INTERNAL_FIXATION",
    "imf": "CLOSED_REDUCTION_IMF",
    "closed reduction imf": "CLOSED_REDUCTION_IMF",
    "closed reduction": "CLOSED_REDUCTION_IMF",
    "intermaxillary fixation": "INTERMAXILLARY_FIXATION_APPLICATION",
    "intermaxillary fixation application": "INTERMAXILLARY_FIXATION_APPLICATION",
    "orbital mesh": "INTERNAL_ORBITAL_RECONSTRUCTION_MESH",
    "orbital mesh reconstruction": "INTERNAL_ORBITAL_RECONSTRUCTION_MESH",
    "internal orbital mesh": "INTERNAL_ORBITAL_RECONSTRUCTION_MESH",
    "psi mesh": "INTERNAL_ORBITAL_RECONSTRUCTION_PSI",
    "orbital psi": "INTERNAL_ORBITAL_RECONSTRUCTION_PSI",
    "patient specific implant": "INTERNAL_ORBITAL_RECONSTRUCTION_PSI",
    "bone graft": "AUTOLOGOUS_BONE_GRAFTING",
    "autologous bone graft": "AUTOLOGOUS_BONE_GRAFTING",
    "autologous bone grafting": "AUTOLOGOUS_BONE_GRAFTING",
    "alloplastic graft": "ALLOPLASTIC_BONE_SUBSTITUTE_GRAFTING",
    "alloplastic grafting": "ALLOPLASTIC_BONE_SUBSTITUTE_GRAFTING",
    "cranialization": "FRONTAL_SINUS_OBLITERATION_OR_CRANIALIZATION",
    "frontal sinus cranialization": "FRONTAL_SINUS_OBLITERATION_OR_CRANIALIZATION",
    "sinus obliteration": "FRONTAL_SINUS_OBLITERATION_OR_CRANIALIZATION",
    "canthopexy": "CANTHOPEXY_MEDIAL_OR_LATERAL",
    "medial canthopexy": "CANTHOPEXY_MEDIAL_OR_LATERAL",
    "tracheostomy": "TRACHEOSTOMY_SURGICAL",
    "surgical tracheostomy": "TRACHEOSTOMY_SURGICAL",
    "coronoidectomy": "CORONOIDECTOMY_FOR_IMPINGEMENT",
    "tooth extraction": "TOOTH_EXTRACTION_IN_FRACTURE_LINE",
}

SYNONYMS_APPROACHES = {
    "coronal": "CORONAL_BICORONAL",
    "bicoronal": "CORONAL_BICORONAL",
    "coronal flap": "CORONAL_BICORONAL",
    "bicoronal flap": "CORONAL_BICORONAL",
    "subciliary": "SUBCILIARY_TRANSCUTANEOUS",
    "subciliary approach": "SUBCILIARY_TRANSCUTANEOUS",
    "transconjunctival": "TRANSCONJUNCTIVAL_RETROSEPTAL_PRESEPTAL",
    "transconjunctival approach": "TRANSCONJUNCTIVAL_RETROSEPTAL_PRESEPTAL",
    "subtarsal": "SUBTARSAL_INFRAORBITAL",
    "subtarsal approach": "SUBTARSAL_INFRAORBITAL",
    "infraorbital": "SUBTARSAL_INFRAORBITAL",
    "vestibular": "MAXILLARY_VESTIBULAR_GINGIVOBUCCAL",
    "maxillary vestibular": "MAXILLARY_VESTIBULAR_GINGIVOBUCCAL",
    "upper gingivobuccal": "MAXILLARY_VESTIBULAR_GINGIVOBUCCAL",
    "intraoral": "MANDIBULAR_VESTIBULAR_INTRAORAL",
    "mandibular vestibular": "MANDIBULAR_VESTIBULAR_INTRAORAL",
    "lower gingivobuccal": "MANDIBULAR_VESTIBULAR_INTRAORAL",
    "risdon": "RISDON_SUBMANDIBULAR",
    "submandibular": "RISDON_SUBMANDIBULAR",
    "submandibular approach": "RISDON_SUBMANDIBULAR",
    "retromandibular": "RETROMANDIBULAR",
    "retromandibular approach": "RETROMANDIBULAR",
    "preauricular": "PREAURICULAR_ENDRUM",
    "preauricular approach": "PREAURICULAR_ENDRUM",
    "laceration": "LOCAL_LACERATION_EXISTING",
    "existing laceration": "LOCAL_LACERATION_EXISTING",
    "trocar": "PERCUTANEOUS_TROCAR",
    "percutaneous trocar": "PERCUTANEOUS_TROCAR",
}

SYNONYMS_REDUCTION = {
    "closed": "CLOSED_MANUAL_OR_TRACTION_ONLY",
    "closed manual": "CLOSED_MANUAL_OR_TRACTION_ONLY",
    "manual traction": "CLOSED_MANUAL_OR_TRACTION_ONLY",
    "open direct": "OPEN_DIRECT_ANATOMIC_SIMPLE",
    "direct anatomic": "OPEN_DIRECT_ANATOMIC_SIMPLE",
    "direct simple": "OPEN_DIRECT_ANATOMIC_SIMPLE",
    "simple anatomic": "OPEN_DIRECT_ANATOMIC_SIMPLE",
    "multiaxial": "OPEN_MULTIAXIAL_DIFFICULT_TRACTION",
    "difficult traction": "OPEN_MULTIAXIAL_DIFFICULT_TRACTION",
    "multiaxial traction": "OPEN_MULTIAXIAL_DIFFICULT_TRACTION",
    "comminuted reassembly": "OPEN_COMMINUTED_REASSEMBLY_PUZZLE",
    "puzzle reassembly": "OPEN_COMMINUTED_REASSEMBLY_PUZZLE",
    "comminuted puzzle": "OPEN_COMMINUTED_REASSEMBLY_PUZZLE",
    "navigation": "COMPUTER_ASSISTED_NAVIGATION_OR_PSI",
    "computer assisted": "COMPUTER_ASSISTED_NAVIGATION_OR_PSI",
    "psi guided": "COMPUTER_ASSISTED_NAVIGATION_OR_PSI",
    "conservative": "NOT_APPLICABLE_CONSERVATIVE",
    "undocumented": "UNDOCUMENTED",
}

SYNONYMS_SEVERITY = {
    "simple": "UNDISPLACED_SIMPLE",
    "undisplaced": "UNDISPLACED_SIMPLE",
    "non-displaced": "UNDISPLACED_SIMPLE",
    "displaced": "DISPLACED_NON_COMMINUTED",
    "displaced non-comminuted": "DISPLACED_NON_COMMINUTED",
    "displaced non comminuted": "DISPLACED_NON_COMMINUTED",
    "comminuted": "COMMINUTED_SEGMENTAL",
    "segmental": "COMMINUTED_SEGMENTAL",
    "comminuted segmental": "COMMINUTED_SEGMENTAL",
    "crush": "HIGH_ENERGY_CRUSH_BONE_LOSS",
    "bone loss": "HIGH_ENERGY_CRUSH_BONE_LOSS",
    "high energy crush": "HIGH_ENERGY_CRUSH_BONE_LOSS",
    "defect": "DEFECT_OR_AVULSION",
    "avulsion": "DEFECT_OR_AVULSION",
    "undocumented": "UNSPECIFIED_OR_UNDOCUMENTED",
    "unspecified": "UNSPECIFIED_OR_UNDOCUMENTED",
}

SYNONYMS_COMPLICATIONS = {
    "none": "NONE_DOCUMENTED",
    "none documented": "NONE_DOCUMENTED",
    "uneventful": "NONE_DOCUMENTED",
    "no complications": "NONE_DOCUMENTED",
    "hemorrhage": "SIGNIFICANT_HAEMORRHAGE_INTERNAL_MAXILLARY_OR_ETHMOIDAL",
    "haemorrhage": "SIGNIFICANT_HAEMORRHAGE_INTERNAL_MAXILLARY_OR_ETHMOIDAL",
    "internal maxillary bleed": "SIGNIFICANT_HAEMORRHAGE_INTERNAL_MAXILLARY_OR_ETHMOIDAL",
    "maxillary hemorrhage": "SIGNIFICANT_HAEMORRHAGE_INTERNAL_MAXILLARY_OR_ETHMOIDAL",
    "dural tear": "DURAL_TEAR_CSF_LEAK",
    "csf leak": "DURAL_TEAR_CSF_LEAK",
    "orbital tension": "ORBITAL_APEX_SYNDROME_OR_RETROBULBAR_TENSION",
    "retrobulbar hematoma": "ORBITAL_APEX_SYNDROME_OR_RETROBULBAR_TENSION",
    "facial nerve transection": "FACIAL_NERVE_BRANCH_TRANSECTION",
    "airway compromise": "AIRWAY_COMPROMISE_DIFFICULT_INTUBATION",
    "difficult intubation": "AIRWAY_COMPROMISE_DIFFICULT_INTUBATION",
    "hardware failure": "INSTRUMENT_OR_HARDWARE_FAILURE_IN_SITU",
    "anesthetic instability": "CARDIAC_OR_ANAESTHETIC_INSTABILITY",
}


class SurgicalComplexityEvaluator:
    """
    Deterministic rule-based evaluation engine for assessing the extent and technical
    complexity of maxillofacial surgery performed.
    """

    def __init__(self, rubric_csv_path: Optional[str] = None):
        if rubric_csv_path is None:
            rubric_csv_path = os.path.join(
                os.path.dirname(os.path.dirname(__file__)),
                "data",
                "surgical_complexity_rubric_v1.csv"
            )
        self.rubric_csv_path = rubric_csv_path
        self._rubric_rules = self._load_rubric_metadata()

    def _load_rubric_metadata(self) -> Dict[str, Dict[str, str]]:
        rules = {}
        if os.path.exists(self.rubric_csv_path):
            with open(self.rubric_csv_path, "r", encoding="utf-8") as f:
                reader = csv.DictReader(f)
                for row in reader:
                    crit_id = row.get("criterion_id")
                    if crit_id:
                        rules[crit_id] = row
        return rules

    def _normalize_synonyms(self, case: Dict[str, Any]) -> Dict[str, Any]:
        """Maps recognized clinical synonyms to canonical rubric enum strings."""
        if not isinstance(case, dict):
            return case

        # Normalize procedures
        op = case.get("operative_details")
        if isinstance(op, dict):
            procs = op.get("procedures_performed")
            if isinstance(procs, list):
                new_procs = []
                for p in procs:
                    if isinstance(p, str):
                        key = p.strip().lower()
                        new_procs.append(SYNONYMS_PROCEDURES.get(key, p))
                    else:
                        new_procs.append(p)
                op["procedures_performed"] = new_procs

            approaches = op.get("surgical_approaches")
            if isinstance(approaches, list):
                new_app = []
                for a in approaches:
                    if isinstance(a, str):
                        key = a.strip().lower()
                        new_app.append(SYNONYMS_APPROACHES.get(key, a))
                    else:
                        new_app.append(a)
                op["surgical_approaches"] = new_app

            red = op.get("reduction_complexity")
            if isinstance(red, str):
                key = red.strip().lower()
                op["reduction_complexity"] = SYNONYMS_REDUCTION.get(key, red)

        # Normalize fracture severity
        fc = case.get("fracture_characterization")
        if isinstance(fc, dict):
            sev = fc.get("documented_severity")
            if isinstance(sev, str):
                key = sev.strip().lower()
                fc["documented_severity"] = SYNONYMS_SEVERITY.get(key, sev)

        # Normalize intraoperative complications
        ir = case.get("intraoperative_events_and_resources")
        if isinstance(ir, dict):
            comps = ir.get("intraoperative_complications")
            if isinstance(comps, list):
                new_comps = []
                for c in comps:
                    if isinstance(c, str):
                        key = c.strip().lower()
                        new_comps.append(SYNONYMS_COMPLICATIONS.get(key, c))
                    else:
                        new_comps.append(c)
                ir["intraoperative_complications"] = new_comps

        return case

    def evaluate_case(self, case_data: Dict[str, Any]) -> Dict[str, Any]:
        """
        Main entry point for evaluating surgical complexity.
        Returns multi-attribute criterion-level profiles, missing inputs, evidence references,
        uncertainty, rubric version, and human review flags.
        """
        # 1. Structural pre-flight validation
        if not isinstance(case_data, dict):
            return {
                "evaluation_status": "REJECTED_INVALID_INPUT",
                "case_id": "UNKNOWN",
                "rubric_version": RUBRIC_VERSION,
                "validation_errors": ["Case data must be a valid JSON dictionary."],
                "criteria_profiles": {},
                "composite_score": None,
                "composite_score_calculated": False,
                "missing_inputs": ["Case data must be a valid JSON dictionary."],
                "human_review_required": True,
                "evaluator_disclaimer": self._get_disclaimer()
            }

        # Normalize synonyms on a deep copy
        case = self._normalize_synonyms(copy.deepcopy(case_data))
        validation_errors = self._validate_structure(case)
        case_id = case.get("case_metadata", {}).get("pseudonymous_case_id", "UNKNOWN")

        if validation_errors:
            return {
                "evaluation_status": "REJECTED_INVALID_INPUT",
                "case_id": case_id,
                "rubric_version": RUBRIC_VERSION,
                "validation_errors": validation_errors,
                "criteria_profiles": {},
                "composite_score": None,
                "composite_score_calculated": False,
                "missing_inputs": validation_errors,
                "human_review_required": True,
                "evaluator_disclaimer": self._get_disclaimer()
            }

        # 2. Evaluate criteria independently
        crit_01 = self._eval_crit_01_fracture_severity(case)
        crit_02 = self._eval_crit_02_regions_and_bones(case)
        crit_03 = self._eval_crit_03_reduction_complexity(case)
        crit_04 = self._eval_crit_04_procedures(case)
        crit_05 = self._eval_crit_05_hardware(case)
        crit_06 = self._eval_crit_06_soft_tissue_injuries(case)
        crit_07 = self._eval_crit_07_approaches_and_staging(case)
        crit_08 = self._eval_crit_08_duration_and_blood_loss(case)
        crit_09 = self._eval_crit_09_intraop_complications(case)

        criteria_profiles = {
            "COMPLEX-CRIT-01": crit_01,
            "COMPLEX-CRIT-02": crit_02,
            "COMPLEX-CRIT-03": crit_03,
            "COMPLEX-CRIT-04": crit_04,
            "COMPLEX-CRIT-05": crit_05,
            "COMPLEX-CRIT-06": crit_06,
            "COMPLEX-CRIT-07": crit_07,
            "COMPLEX-CRIT-08": crit_08,
            "COMPLEX-CRIT-09": crit_09,
        }

        # Collect missing inputs & uncertainty across criteria
        all_missing = []
        human_review_reasons = []
        conflicting_reasons = []
        insufficient_data_criteria = []

        for cid, prof in criteria_profiles.items():
            if prof.get("missing_inputs"):
                all_missing.extend([f"{cid}: {m}" for m in prof["missing_inputs"]])
            if prof.get("status") == STATUS_INSUFFICIENT_DATA:
                insufficient_data_criteria.append(cid)
            elif prof.get("status") == STATUS_CONFLICTING_EVIDENCE:
                conflicting_reasons.append(f"{cid}: {prof.get('human_review_reason') or prof.get('notes')}")
            if prof.get("human_review_flag"):
                human_review_reasons.append(f"{cid}: {prof.get('human_review_reason')}")

        # 3. Cross-section consistency checks between operative notes and hardware counts
        op = case.get("operative_details", {})
        hw = case.get("hardware_inventory", {})
        procs = op.get("procedures_performed", [])
        hw_doc = hw.get("hardware_documented", False)
        plates = hw.get("plate_count")
        screws = hw.get("screw_count")
        meshes = hw.get("mesh_implant_count", 0) or 0
        recon = hw.get("reconstruction_plate_used", False)

        open_fixation_procs = {
            "OPEN_REDUCTION_INTERNAL_FIXATION",
            "INTERNAL_ORBITAL_RECONSTRUCTION_MESH",
            "INTERNAL_ORBITAL_RECONSTRUCTION_PSI"
        }
        has_open_fixation = any(p in open_fixation_procs for p in procs)
        is_only_closed = len(procs) > 0 and all(p in {"CLOSED_REDUCTION_IMF", "INTERMAXILLARY_FIXATION_APPLICATION"} for p in procs)

        if has_open_fixation and hw_doc and (plates == 0 and screws == 0 and meshes == 0 and not recon):
            conflicting_reasons.append(
                "CROSS_SECTION_DISCREPANCY: Operative procedures include open internal fixation/mesh, but hardware inventory documents 0 plates, 0 screws, and 0 meshes."
            )

        if is_only_closed and ((plates is not None and plates > 0) or recon or meshes > 0):
            conflicting_reasons.append(
                "CROSS_SECTION_DISCREPANCY: Operative procedures are exclusively closed reduction (IMF), but internal rigid osteosynthesis hardware is documented."
            )

        if "INTERNAL_ORBITAL_RECONSTRUCTION_MESH" in procs and hw_doc and meshes == 0 and not hw.get("custom_patient_specific_implant_used", False):
            conflicting_reasons.append(
                "CROSS_SECTION_DISCREPANCY: Operative procedure specifies INTERNAL_ORBITAL_RECONSTRUCTION_MESH, but mesh_implant_count is 0."
            )

        staged = op.get("staged_procedure", {})
        if not staged.get("is_staged", False) and staged.get("stage_number") is not None and staged.get("stage_number") > 1:
            conflicting_reasons.append(
                f"CROSS_SECTION_DISCREPANCY: staged_procedure.is_staged is False, but stage_number is {staged.get('stage_number')}."
            )

        # Check if case has insufficient information to calculate a defensible profile
        if len(insufficient_data_criteria) >= 4 or (
            crit_01["status"] == STATUS_INSUFFICIENT_DATA and crit_02["status"] == STATUS_INSUFFICIENT_DATA
        ):
            overall_status = "INSUFFICIENT_DATA_FOR_DEFENSIBLE_PROFILE"
            needs_human_review = True
            human_review_reasons.append("Multiple critical operative and fracture criteria lack required documentation.")
        elif conflicting_reasons:
            overall_status = "CONFLICTING_OPERATIVE_EVIDENCE"
            needs_human_review = True
            human_review_reasons.extend(conflicting_reasons)
        elif human_review_reasons:
            overall_status = "COMPLETED_PROFILES_HUMAN_REVIEW_RECOMMENDED"
            needs_human_review = True
        else:
            overall_status = "COMPLETED_INDEPENDENT_PROFILES"
            needs_human_review = False

        return {
            "evaluation_status": overall_status,
            "case_id": case_id,
            "rubric_version": RUBRIC_VERSION,
            "composite_score": None,
            "composite_score_calculated": False,
            "composite_score_status": "PROHIBITED_UNVALIDATED_PARALLEL_PROFILES_ONLY",
            "criteria_profiles": criteria_profiles,
            "missing_inputs": all_missing,
            "human_review_required": needs_human_review,
            "human_review_flags": human_review_reasons,
            "evaluator_disclaimer": self._get_disclaimer()
        }

    # -------------------------------------------------------------------------
    # Structural Pre-flight Validation
    # -------------------------------------------------------------------------
    def _validate_structure(self, case: Dict[str, Any]) -> List[str]:
        errors = []
        if not isinstance(case, dict):
            return ["Case data must be a valid JSON dictionary."]

        top_keys = [
            "case_metadata",
            "fracture_characterization",
            "operative_details",
            "hardware_inventory",
            "soft_tissue_and_associated_injuries",
            "intraoperative_events_and_resources",
            "complexity_evaluation_audit"
        ]
        for tk in top_keys:
            if tk not in case:
                errors.append(f"Missing required top-level section: '{tk}'")
            elif not isinstance(case[tk], dict):
                errors.append(f"Top-level section '{tk}' must be a JSON dictionary.")

        if errors:
            return errors

        meta = case["case_metadata"]
        cid = meta.get("pseudonymous_case_id")
        if not cid:
            errors.append("case_metadata.pseudonymous_case_id is required.")
        elif not isinstance(cid, str) or not re.match(r"^CASE-[A-Z0-9]{4,12}$", cid):
            errors.append(f"Invalid pseudonymous case ID format: '{cid}'. Must match '^CASE-[A-Z0-9]{{4,12}}$'.")

        # Fracture characterization
        fc = case["fracture_characterization"]
        if not isinstance(fc.get("fracture_locations", []), list):
            errors.append("fracture_characterization.fracture_locations must be a list.")
        sev = fc.get("documented_severity")
        if sev is not None and sev not in VALID_SEVERITIES:
            errors.append(f"Unsupported value for documented_severity: '{sev}'. Must be one of: {sorted(list(VALID_SEVERITIES))}")

        # Operative details
        op = case["operative_details"]
        if not isinstance(op.get("anatomical_regions_operated", []), list):
            errors.append("operative_details.anatomical_regions_operated must be a list.")
        if not isinstance(op.get("bones_operated", []), list):
            errors.append("operative_details.bones_operated must be a list.")
        red = op.get("reduction_complexity")
        if red is not None and red not in VALID_REDUCTIONS:
            errors.append(f"Unsupported value for reduction_complexity: '{red}'. Must be one of: {sorted(list(VALID_REDUCTIONS))}")
        procs = op.get("procedures_performed", [])
        if not isinstance(procs, list):
            errors.append("operative_details.procedures_performed must be a list.")
        else:
            for p in procs:
                if p not in VALID_PROCEDURES:
                    errors.append(f"Unsupported procedure in procedures_performed: '{p}'.")
        approaches = op.get("surgical_approaches", [])
        if not isinstance(approaches, list):
            errors.append("operative_details.surgical_approaches must be a list.")
        else:
            for a in approaches:
                if a not in VALID_APPROACHES:
                    errors.append(f"Unsupported approach in surgical_approaches: '{a}'.")

        # Hardware inventory
        hw = case["hardware_inventory"]
        for field in ["plate_count", "screw_count", "mesh_implant_count"]:
            val = hw.get(field)
            if val is not None and (not isinstance(val, int) or isinstance(val, bool)):
                errors.append(f"hardware_inventory.{field} must be an integer or null, got {type(val).__name__}: '{val}'")
            elif val is not None and val < 0:
                errors.append(f"hardware_inventory.{field} cannot be negative: {val}")

        # Intraoperative events & resources
        ir = case["intraoperative_events_and_resources"]
        for field in ["operative_duration_minutes", "estimated_blood_loss_ml", "blood_transfusion_units"]:
            val = ir.get(field)
            if val is not None and (not isinstance(val, (int, float)) or isinstance(val, bool)):
                errors.append(f"intraoperative_events_and_resources.{field} must be a number or null, got {type(val).__name__}: '{val}'")

        comps = ir.get("intraoperative_complications")
        if comps is not None:
            if not isinstance(comps, list):
                errors.append("intraoperative_events_and_resources.intraoperative_complications must be a list or null.")
            else:
                for c in comps:
                    if c not in VALID_COMPLICATIONS:
                        errors.append(f"Unsupported complication in intraoperative_complications: '{c}'.")

        return errors

    # -------------------------------------------------------------------------
    # Criterion 1: Fracture Number and Documented Severity
    # -------------------------------------------------------------------------
    def _eval_crit_01_fracture_severity(self, case: Dict[str, Any]) -> Dict[str, Any]:
        fc = case.get("fracture_characterization", {})
        locations = fc.get("fracture_locations", [])
        severity = fc.get("documented_severity")
        panfacial = bool(fc.get("panfacial_involvement", False))
        bilateral = bool(fc.get("bilateral_injury", False))

        missing = []
        if severity is None or severity == "UNSPECIFIED_OR_UNDOCUMENTED":
            missing.append("documented_severity is missing or undocumented")

        if not locations:
            missing.append("fracture_locations array is empty")

        if missing:
            return {
                "criterion_id": "COMPLEX-CRIT-01",
                "name": "Fracture Number and Documented Severity",
                "status": STATUS_INSUFFICIENT_DATA,
                "fracture_count": len(locations),
                "severity_grade": severity,
                "complexity_tier": "UNDETERMINED_INSUFFICIENT_DATA",
                "missing_inputs": missing,
                "evidence_ids": ["CANON-CH12-EVD-001", "CANON-RES-EVD-014"],
                "human_review_flag": True,
                "human_review_reason": "Preoperative fracture severity or location count unrecorded.",
                "rubric_version": RUBRIC_VERSION,
                "notes": "Never infer single/mild fracture from missing imaging documentation."
            }

        # Deterministic tier categorization pending surgeon validation
        if panfacial or severity in ("COMMINUTED_SEGMENTAL", "HIGH_ENERGY_CRUSH_BONE_LOSS", "DEFECT_OR_AVULSION") or len(locations) >= 4:
            tier = "HIGH_COMPLEXITY_SKELETAL_INJURY"
        elif bilateral or len(locations) >= 2 or severity == "DISPLACED_NON_COMMINUTED":
            tier = "MODERATE_COMPLEXITY_SKELETAL_INJURY"
        else:
            tier = "LOW_COMPLEXITY_SKELETAL_INJURY"

        return {
            "criterion_id": "COMPLEX-CRIT-01",
            "name": "Fracture Number and Documented Severity",
            "status": STATUS_ASSESSABLE,
            "fracture_count": len(locations),
            "fracture_locations": locations,
            "documented_severity": severity,
            "bilateral_injury": bilateral,
            "panfacial_involvement": panfacial,
            "complexity_tier": tier,
            "surgeon_validation_status": "PENDING_SURGEON_VALIDATION",
            "missing_inputs": [],
            "evidence_ids": ["CANON-CH12-EVD-001", "CANON-RES-EVD-014"],
            "human_review_flag": False,
            "human_review_reason": None,
            "rubric_version": RUBRIC_VERSION,
            "notes": "Morphology variables carry lower inter-rater agreement (Mittermiller 2019)."
        }

    # -------------------------------------------------------------------------
    # Criterion 2: Number of Anatomical Regions and Bones Operated On
    # -------------------------------------------------------------------------
    def _eval_crit_02_regions_and_bones(self, case: Dict[str, Any]) -> Dict[str, Any]:
        op = case.get("operative_details", {})
        regions = op.get("anatomical_regions_operated", [])
        bones = op.get("bones_operated", [])

        missing = []
        if not regions:
            missing.append("anatomical_regions_operated is unrecorded")
        if not bones:
            missing.append("bones_operated is unrecorded")

        if missing:
            return {
                "criterion_id": "COMPLEX-CRIT-02",
                "name": "Number of Anatomical Regions and Bones Operated On",
                "status": STATUS_INSUFFICIENT_DATA,
                "region_count": len(regions),
                "bone_count": len(bones),
                "complexity_tier": "UNDETERMINED_INSUFFICIENT_DATA",
                "missing_inputs": missing,
                "evidence_ids": ["CANON-CH12-EVD-001", "CANON-ATLAS-CH19-EVD-001"],
                "human_review_flag": True,
                "human_review_reason": "Operative regions or operated bone list missing.",
                "rubric_version": RUBRIC_VERSION,
                "notes": "Records only what was actually operated on; does not assume unlisted bones were intact or explored."
            }

        # Categorization
        if len(regions) >= 3 or len(bones) >= 4:
            tier = "POLYSTOTIC_MULTI_COMPARTMENT_SURGERY"
        elif len(regions) == 2 or len(bones) in (2, 3):
            tier = "BI_COMPARTMENT_OLIGOSTOTIC_SURGERY"
        else:
            tier = "MONOSTOTIC_SINGLE_COMPARTMENT_SURGERY"

        return {
            "criterion_id": "COMPLEX-CRIT-02",
            "name": "Number of Anatomical Regions and Bones Operated On",
            "status": STATUS_ASSESSABLE,
            "regions_operated": regions,
            "region_count": len(regions),
            "bones_operated": bones,
            "bone_count": len(bones),
            "complexity_tier": tier,
            "surgeon_validation_status": "PENDING_SURGEON_VALIDATION",
            "missing_inputs": [],
            "evidence_ids": ["CANON-CH12-EVD-001", "CANON-ATLAS-CH19-EVD-001"],
            "human_review_flag": False,
            "human_review_reason": None,
            "rubric_version": RUBRIC_VERSION,
            "notes": "Anti-double-counting: measures surgical exposure burden, not initial fracture sites."
        }

    # -------------------------------------------------------------------------
    # Criterion 3: Reconstruction and Reduction Complexity
    # -------------------------------------------------------------------------
    def _eval_crit_03_reduction_complexity(self, case: Dict[str, Any]) -> Dict[str, Any]:
        op = case.get("operative_details", {})
        reduction = op.get("reduction_complexity")

        if not reduction or reduction == "UNDOCUMENTED":
            return {
                "criterion_id": "COMPLEX-CRIT-03",
                "name": "Reconstruction and Reduction Complexity",
                "status": STATUS_INSUFFICIENT_DATA,
                "reduction_complexity": None,
                "complexity_tier": "UNDETERMINED_INSUFFICIENT_DATA",
                "missing_inputs": ["reduction_complexity is undocumented"],
                "evidence_ids": ["CANON-CH12-EVD-001", "CANON-RES-EVD-005"],
                "human_review_flag": True,
                "human_review_reason": "Technique of reduction unrecorded in operative narrative.",
                "rubric_version": RUBRIC_VERSION,
                "notes": "Cannot default undocumented reduction to simple."
            }

        tier_map = {
            "CLOSED_MANUAL_OR_TRACTION_ONLY": "LEVEL_1_CLOSED_MINIMAL",
            "OPEN_DIRECT_ANATOMIC_SIMPLE": "LEVEL_2_DIRECT_ANATOMIC",
            "OPEN_MULTIAXIAL_DIFFICULT_TRACTION": "LEVEL_3_MULTIAXIAL_DIFFICULT",
            "OPEN_COMMINUTED_REASSEMBLY_PUZZLE": "LEVEL_4_COMPLEX_COMMINUTED_REASSEMBLY",
            "COMPUTER_ASSISTED_NAVIGATION_OR_PSI": "LEVEL_4_ADVANCED_COMPUTER_GUIDED",
            "NOT_APPLICABLE_CONSERVATIVE": "LEVEL_0_NOT_APPLICABLE"
        }

        tier = tier_map.get(reduction, "UNKNOWN_TIER")
        return {
            "criterion_id": "COMPLEX-CRIT-03",
            "name": "Reconstruction and Reduction Complexity",
            "status": STATUS_ASSESSABLE,
            "reduction_complexity": reduction,
            "complexity_tier": tier,
            "surgeon_validation_status": "PENDING_SURGEON_VALIDATION",
            "missing_inputs": [],
            "evidence_ids": ["CANON-CH12-EVD-001", "CANON-RES-EVD-005"],
            "human_review_flag": False,
            "human_review_reason": None,
            "rubric_version": RUBRIC_VERSION,
            "notes": "Captures the mechanics of bone re-alignment."
        }

    # -------------------------------------------------------------------------
    # Criterion 4: Procedures Performed
    # -------------------------------------------------------------------------
    def _eval_crit_04_procedures(self, case: Dict[str, Any]) -> Dict[str, Any]:
        op = case.get("operative_details", {})
        procs = op.get("procedures_performed", [])

        if not procs:
            return {
                "criterion_id": "COMPLEX-CRIT-04",
                "name": "Procedures Performed",
                "status": STATUS_INSUFFICIENT_DATA,
                "procedures_count": 0,
                "complexity_tier": "UNDETERMINED_INSUFFICIENT_DATA",
                "missing_inputs": ["procedures_performed array is empty"],
                "evidence_ids": ["CANON-ATLAS-CH19-EVD-001", "CANON-RES-EVD-003"],
                "human_review_flag": True,
                "human_review_reason": "Operative procedures list omitted.",
                "rubric_version": RUBRIC_VERSION,
                "notes": "Operative report missing procedure coding."
            }

        high_risk_procs = {
            "FRONTAL_SINUS_OBLITERATION_OR_CRANIALIZATION",
            "AUTOLOGOUS_BONE_GRAFTING",
            "INTERNAL_ORBITAL_RECONSTRUCTION_PSI",
            "TRACHEOSTOMY_SURGICAL"
        }
        has_high_risk = any(p in high_risk_procs for p in procs)

        if len(procs) >= 4 or has_high_risk:
            tier = "HIGH_PROCEDURAL_COMPLEXITY"
        elif len(procs) >= 2:
            tier = "MODERATE_PROCEDURAL_COMPLEXITY"
        else:
            tier = "SINGLE_PROCEDURE_COMPLEXITY"

        return {
            "criterion_id": "COMPLEX-CRIT-04",
            "name": "Procedures Performed",
            "status": STATUS_ASSESSABLE,
            "procedures_performed": procs,
            "procedures_count": len(procs),
            "high_risk_procedures_present": has_high_risk,
            "complexity_tier": tier,
            "surgeon_validation_status": "PENDING_SURGEON_VALIDATION",
            "missing_inputs": [],
            "evidence_ids": ["CANON-ATLAS-CH19-EVD-001", "CANON-RES-EVD-003"],
            "human_review_flag": False,
            "human_review_reason": None,
            "rubric_version": RUBRIC_VERSION,
            "notes": "Captures surgical procedures executed, not the hardware quantity used within them."
        }

    # -------------------------------------------------------------------------
    # Criterion 5: Fixation Hardware Requirements
    # -------------------------------------------------------------------------
    def _eval_crit_05_hardware(self, case: Dict[str, Any]) -> Dict[str, Any]:
        hw = case.get("hardware_inventory", {})
        documented = hw.get("hardware_documented", False)
        plates = hw.get("plate_count")
        screws = hw.get("screw_count")
        meshes = hw.get("mesh_implant_count", 0) or 0
        recon_plate = hw.get("reconstruction_plate_used", False)
        psi_used = hw.get("custom_patient_specific_implant_used", False)
        sites = hw.get("fixation_sites", [])

        # 1. Contradiction: hardware_documented is False but counts > 0
        if not documented and ((plates is not None and plates > 0) or (screws is not None and screws > 0)):
            return {
                "criterion_id": "COMPLEX-CRIT-05",
                "name": "Fixation Hardware Requirements",
                "status": STATUS_CONFLICTING_EVIDENCE,
                "complexity_tier": "CONFLICTING_HARDWARE_LOG",
                "missing_inputs": [],
                "evidence_ids": ["CANON-RES-EVD-009", "CANON-RES-EVD-010"],
                "human_review_flag": True,
                "human_review_reason": "Discrepancy: hardware_documented is False but non-zero hardware count is listed.",
                "rubric_version": RUBRIC_VERSION,
                "notes": "Conflicting hardware documentation."
            }

        # 2. Missing hardware log entirely
        if not documented or (plates is None and screws is None):
            return {
                "criterion_id": "COMPLEX-CRIT-05",
                "name": "Fixation Hardware Requirements",
                "status": STATUS_INSUFFICIENT_DATA,
                "complexity_tier": "UNDETERMINED_INSUFFICIENT_DATA",
                "missing_inputs": ["Hardware inventory not documented in record"],
                "evidence_ids": ["CANON-RES-EVD-009", "CANON-RES-EVD-010"],
                "human_review_flag": True,
                "human_review_reason": "Implant logs unrecorded.",
                "rubric_version": RUBRIC_VERSION,
                "notes": "Missing hardware log flagged."
            }

        # 3. Hardware documented is True, but one count is missing (None)
        missing = []
        if plates is None:
            missing.append("plate_count is null or unrecorded despite hardware being documented")
        if screws is None:
            missing.append("screw_count is null or unrecorded despite hardware being documented")

        if missing:
            return {
                "criterion_id": "COMPLEX-CRIT-05",
                "name": "Fixation Hardware Requirements",
                "status": STATUS_INSUFFICIENT_DATA,
                "complexity_tier": "UNDETERMINED_INSUFFICIENT_DATA",
                "missing_inputs": missing,
                "evidence_ids": ["CANON-RES-EVD-009", "CANON-RES-EVD-010"],
                "human_review_flag": True,
                "human_review_reason": "Incomplete hardware inventory (plate or screw count missing).",
                "rubric_version": RUBRIC_VERSION,
                "notes": "Never infer missing hardware counts as zero."
            }

        # 4. Contradiction check: plates present but 0 screws documented
        if plates > 0 and screws == 0:
            return {
                "criterion_id": "COMPLEX-CRIT-05",
                "name": "Fixation Hardware Requirements",
                "status": STATUS_CONFLICTING_EVIDENCE,
                "complexity_tier": "CONFLICTING_HARDWARE_LOG",
                "missing_inputs": [],
                "evidence_ids": ["CANON-RES-EVD-009", "CANON-RES-EVD-010"],
                "human_review_flag": True,
                "human_review_reason": f"Discrepancy: {plates} plates documented with 0 screws.",
                "rubric_version": RUBRIC_VERSION,
                "notes": "Hardware log discordance requires manual chart verification."
            }

        if recon_plate or psi_used or plates >= 5 or screws >= 20:
            tier = "HEAVY_HARDWARE_BURDEN"
        elif plates >= 2 or screws >= 8 or meshes >= 1:
            tier = "MODERATE_HARDWARE_BURDEN"
        else:
            tier = "LOW_HARDWARE_BURDEN"

        return {
            "criterion_id": "COMPLEX-CRIT-05",
            "name": "Fixation Hardware Requirements",
            "status": STATUS_ASSESSABLE,
            "plate_count": plates,
            "screw_count": screws,
            "mesh_count": meshes,
            "reconstruction_plate_used": recon_plate,
            "psi_used": psi_used,
            "fixation_sites_count": len(sites),
            "complexity_tier": tier,
            "surgeon_validation_status": "PENDING_SURGEON_VALIDATION",
            "missing_inputs": [],
            "evidence_ids": ["CANON-RES-EVD-009", "CANON-RES-EVD-010"],
            "human_review_flag": False,
            "human_review_reason": None,
            "rubric_version": RUBRIC_VERSION,
            "notes": "Biomechanical load-bearing vs load-sharing hardware recorded."
        }

    # -------------------------------------------------------------------------
    # Criterion 6: Soft-Tissue Repair and Associated Injuries
    # -------------------------------------------------------------------------
    def _eval_crit_06_soft_tissue_injuries(self, case: Dict[str, Any]) -> Dict[str, Any]:
        st = case.get("soft_tissue_and_associated_injuries", {})
        fields = [
            "concomitant_cervical_spine_injury",
            "concomitant_traumatic_brain_injury",
            "concomitant_vascular_injury",
            "extensive_facial_lacerations_or_degloving",
            "primary_nerve_repair_or_decompression",
            "lacrimal_system_repair_or_intubation"
        ]
        has_any_doc = any(st.get(f) is not None for f in fields)
        if not st or not has_any_doc:
            return {
                "criterion_id": "COMPLEX-CRIT-06",
                "name": "Soft-Tissue Repair and Associated Injuries",
                "status": STATUS_INSUFFICIENT_DATA,
                "complexity_tier": "UNDETERMINED_INSUFFICIENT_DATA",
                "missing_inputs": ["soft_tissue_and_associated_injuries documentation is missing or unrecorded"],
                "evidence_ids": ["CANON-CH12-EVD-006", "CANON-CH12-EVD-008"],
                "human_review_flag": True,
                "human_review_reason": "Absence of soft-tissue assessment record; cannot infer isolated skeletal injury from silence.",
                "rubric_version": RUBRIC_VERSION,
                "notes": "Never assume silence means no soft-tissue damage."
            }

        cspine = bool(st.get("concomitant_cervical_spine_injury", False))
        tbi = bool(st.get("concomitant_traumatic_brain_injury", False))
        vasc = bool(st.get("concomitant_vascular_injury", False))
        degloving = bool(st.get("extensive_facial_lacerations_or_degloving", False))
        nerve = bool(st.get("primary_nerve_repair_or_decompression", False))
        lacrimal = bool(st.get("lacrimal_system_repair_or_intubation", False))

        has_severe_concomitant = cspine or tbi or vasc
        has_complex_soft_tissue = degloving or nerve or lacrimal

        if has_severe_concomitant and has_complex_soft_tissue:
            tier = "SEVERE_SYSTEMIC_AND_COMPLEX_SOFT_TISSUE_INVOLVEMENT"
        elif has_severe_concomitant:
            tier = "CONCOMITANT_SYSTEMIC_OR_SPINAL_RISK_FACTOR"
        elif has_complex_soft_tissue:
            tier = "COMPLEX_FACIAL_SOFT_TISSUE_OR_NEUROVASCULAR_REPAIR"
        else:
            tier = "ISOLATED_SKELETAL_NO_COMPLEX_SOFT_TISSUE"

        return {
            "criterion_id": "COMPLEX-CRIT-06",
            "name": "Soft-Tissue Repair and Associated Injuries",
            "status": STATUS_ASSESSABLE,
            "cervical_spine_injury_present": cspine,
            "traumatic_brain_injury_present": tbi,
            "vascular_injury_present": vasc,
            "extensive_soft_tissue_injury": degloving,
            "nerve_repair_performed": nerve,
            "lacrimal_repair_performed": lacrimal,
            "complexity_tier": tier,
            "surgeon_validation_status": "PENDING_SURGEON_VALIDATION",
            "missing_inputs": [],
            "evidence_ids": ["CANON-CH12-EVD-006", "CANON-CH12-EVD-008"],
            "human_review_flag": cspine or vasc,
            "human_review_reason": "Unstable cervical spine or major vascular injury significantly alters intraoperative positioning and risk." if (cspine or vasc) else None,
            "rubric_version": RUBRIC_VERSION,
            "notes": "Denis 3-column C-spine precautions (Fonseca Ch. 12 p. 234)."
        }

    # -------------------------------------------------------------------------
    # Criterion 7: Surgical Approaches and Staged Procedures
    # -------------------------------------------------------------------------
    def _eval_crit_07_approaches_and_staging(self, case: Dict[str, Any]) -> Dict[str, Any]:
        op = case.get("operative_details", {})
        approaches = op.get("surgical_approaches", [])
        staged = op.get("staged_procedure", {})
        is_staged = staged.get("is_staged", False)

        if not approaches:
            return {
                "criterion_id": "COMPLEX-CRIT-07",
                "name": "Surgical Approaches and Staged Procedures",
                "status": STATUS_INSUFFICIENT_DATA,
                "complexity_tier": "UNDETERMINED_INSUFFICIENT_DATA",
                "missing_inputs": ["surgical_approaches array is empty"],
                "evidence_ids": ["CANON-ATLAS-CH19-EVD-001", "CANON-CH12-EVD-001"],
                "human_review_flag": True,
                "human_review_reason": "Surgical incisions and approaches unrecorded.",
                "rubric_version": RUBRIC_VERSION,
                "notes": "Cannot evaluate operative access burden."
            }

        # Staging contradiction:
        if not is_staged and staged.get("stage_number") is not None and staged.get("stage_number") > 1:
            return {
                "criterion_id": "COMPLEX-CRIT-07",
                "name": "Surgical Approaches and Staged Procedures",
                "status": STATUS_CONFLICTING_EVIDENCE,
                "complexity_tier": "CONFLICTING_STAGING_METADATA",
                "missing_inputs": [],
                "evidence_ids": ["CANON-ATLAS-CH19-EVD-001", "CANON-CH12-EVD-001"],
                "human_review_flag": True,
                "human_review_reason": f"Discrepancy: is_staged is False but stage_number is {staged.get('stage_number')}.",
                "rubric_version": RUBRIC_VERSION,
                "notes": "Staging metadata discordance."
            }

        coronal_used = "CORONAL_BICORONAL" in approaches
        extended_approaches = {"CORONAL_BICORONAL", "RETROMANDIBULAR", "PREAURICULAR_ENDRUM"}
        has_extended = any(a in extended_approaches for a in approaches)

        if is_staged or (coronal_used and len(approaches) >= 3) or len(approaches) >= 4:
            tier = "EXTENDED_MULTIPLE_APPROACHES_OR_STAGED"
        elif len(approaches) >= 2 or has_extended:
            tier = "COMBINED_OR_TRANSCUTANEOUS_APPROACHES"
        else:
            tier = "LOCAL_OR_INTRAORAL_SOLO_APPROACH"

        return {
            "criterion_id": "COMPLEX-CRIT-07",
            "name": "Surgical Approaches and Staged Procedures",
            "status": STATUS_ASSESSABLE,
            "approaches_count": len(approaches),
            "surgical_approaches": approaches,
            "coronal_approach_used": coronal_used,
            "is_staged_procedure": is_staged,
            "stage_number": staged.get("stage_number"),
            "complexity_tier": tier,
            "surgeon_validation_status": "PENDING_SURGEON_VALIDATION",
            "missing_inputs": [],
            "evidence_ids": ["CANON-ATLAS-CH19-EVD-001", "CANON-CH12-EVD-001"],
            "human_review_flag": False,
            "human_review_reason": None,
            "rubric_version": RUBRIC_VERSION,
            "notes": "Quantifies access complexity; coronal flap elevation introduces cranial nerve VII branch risk."
        }

    # -------------------------------------------------------------------------
    # Criterion 8: Operative Duration and Blood Loss
    # -------------------------------------------------------------------------
    def _eval_crit_08_duration_and_blood_loss(self, case: Dict[str, Any]) -> Dict[str, Any]:
        ir = case.get("intraoperative_events_and_resources", {})
        duration = ir.get("operative_duration_minutes")
        ebl = ir.get("estimated_blood_loss_ml")
        transfusion = ir.get("blood_transfusion_units", 0)

        missing = []
        if duration is None:
            missing.append("operative_duration_minutes is unrecorded")
        if ebl is None:
            missing.append("estimated_blood_loss_ml is unrecorded")

        if missing:
            return {
                "criterion_id": "COMPLEX-CRIT-08",
                "name": "Operative Duration and Blood Loss",
                "status": STATUS_INSUFFICIENT_DATA,
                "operative_duration_minutes": duration,
                "estimated_blood_loss_ml": ebl,
                "complexity_tier": "UNDETERMINED_INSUFFICIENT_DATA",
                "missing_inputs": missing,
                "evidence_ids": ["CANON-CH12-EVD-008", "CANON-ATLAS-CH19-EVD-001"],
                "human_review_flag": True,
                "human_review_reason": "Operative duration or blood loss unrecorded. Never infer zero blood loss or short duration from silence.",
                "rubric_version": RUBRIC_VERSION,
                "notes": "Anesthetic log unavailable."
            }

        # Check for contradiction: e.g. duration <= 0 or ebl < 0
        if duration <= 0 or ebl < 0:
            return {
                "criterion_id": "COMPLEX-CRIT-08",
                "name": "Operative Duration and Blood Loss",
                "status": STATUS_CONFLICTING_EVIDENCE,
                "complexity_tier": "CONFLICTING_PHYSIOLOGICAL_MEASUREMENTS",
                "missing_inputs": [],
                "evidence_ids": ["CANON-CH12-EVD-008", "CANON-ATLAS-CH19-EVD-001"],
                "human_review_flag": True,
                "human_review_reason": f"Negative or zero physiological values: duration={duration}, ebl={ebl}.",
                "rubric_version": RUBRIC_VERSION,
                "notes": "Physiological recording error."
            }

        transfusion_val = transfusion or 0
        if duration > 300 or ebl > 750 or transfusion_val > 0:
            tier = "PROLONGED_HIGH_PHYSIOLOGICAL_STRESS"
        elif duration > 150 or ebl > 250:
            tier = "MODERATE_DURATION_AND_BLOOD_LOSS"
        else:
            tier = "SHORT_MINIMAL_BLOOD_LOSS"

        # Check for extreme duration (> 12 hours)
        extreme_duration_flag = duration > 720
        extreme_duration_reason = (
            f"Operative duration of {duration} minutes exceeds 12 hours; manual verification recommended to confirm recording accuracy."
            if extreme_duration_flag else None
        )

        return {
            "criterion_id": "COMPLEX-CRIT-08",
            "name": "Operative Duration and Blood Loss",
            "status": STATUS_ASSESSABLE,
            "operative_duration_minutes": duration,
            "estimated_blood_loss_ml": ebl,
            "blood_transfusion_units": transfusion_val,
            "complexity_tier": tier,
            "surgeon_validation_status": "PENDING_SURGEON_VALIDATION",
            "missing_inputs": [],
            "evidence_ids": ["CANON-CH12-EVD-008", "CANON-ATLAS-CH19-EVD-001"],
            "human_review_flag": extreme_duration_flag,
            "human_review_reason": extreme_duration_reason,
            "rubric_version": RUBRIC_VERSION,
            "notes": "Confounded by surgical team speed and training environment."
        }

    # -------------------------------------------------------------------------
    # Criterion 9: Documented Intraoperative Complications and Additional Interventions
    # -------------------------------------------------------------------------
    def _eval_crit_09_intraop_complications(self, case: Dict[str, Any]) -> Dict[str, Any]:
        ir = case.get("intraoperative_events_and_resources", {})
        comps = ir.get("intraoperative_complications")
        interventions = ir.get("unplanned_additional_interventions", [])

        # Missing complication log
        if comps is None or (len(comps) == 0 and not interventions):
            return {
                "criterion_id": "COMPLEX-CRIT-09",
                "name": "Documented Intraoperative Complications and Additional Interventions",
                "status": STATUS_INSUFFICIENT_DATA,
                "complexity_tier": "UNDETERMINED_INSUFFICIENT_DATA",
                "missing_inputs": ["intraoperative_complications is unrecorded or empty without explicit NONE_DOCUMENTED status"],
                "evidence_ids": ["CANON-ATLAS-CH19-EVD-001", "CANON-CH12-EVD-008"],
                "human_review_flag": True,
                "human_review_reason": "Absence of complication documentation cannot be inferred as an uneventful operative course.",
                "rubric_version": RUBRIC_VERSION,
                "notes": "Documentation omission."
            }

        # Check for NONE_DOCUMENTED vs acute complications
        has_none = "NONE_DOCUMENTED" in comps
        real_comps = [c for c in comps if c != "NONE_DOCUMENTED"]

        if has_none and real_comps:
            return {
                "criterion_id": "COMPLEX-CRIT-09",
                "name": "Documented Intraoperative Complications and Additional Interventions",
                "status": STATUS_CONFLICTING_EVIDENCE,
                "complexity_tier": "CONFLICTING_COMPLICATION_LOG",
                "missing_inputs": [],
                "evidence_ids": ["CANON-ATLAS-CH19-EVD-001", "CANON-CH12-EVD-008"],
                "human_review_flag": True,
                "human_review_reason": "Log contains both 'NONE_DOCUMENTED' and active intraoperative complication entries.",
                "rubric_version": RUBRIC_VERSION,
                "notes": "Documentation discrepancy."
            }

        if real_comps or interventions:
            tier = "CRITICAL_INTRAOPERATIVE_EVENT_OR_UNPLANNED_INTERVENTION"
            review_flag = True
            review_reason = f"Intraoperative crisis recorded: {', '.join(real_comps + interventions)}"
        else:
            tier = "UNEVENTFUL_INTRAOPERATIVE_COURSE"
            review_flag = False
            review_reason = None

        return {
            "criterion_id": "COMPLEX-CRIT-09",
            "name": "Documented Intraoperative Complications and Additional Interventions",
            "status": STATUS_ASSESSABLE,
            "intraoperative_complications": real_comps,
            "unplanned_additional_interventions": interventions,
            "complication_count": len(real_comps),
            "complexity_tier": tier,
            "surgeon_validation_status": "PENDING_SURGEON_VALIDATION",
            "missing_inputs": [],
            "evidence_ids": ["CANON-ATLAS-CH19-EVD-001", "CANON-CH12-EVD-008"],
            "human_review_flag": review_flag,
            "human_review_reason": review_reason,
            "rubric_version": RUBRIC_VERSION,
            "notes": "Measures acute intraoperative crises, NOT late postoperative infections."
        }

    def _get_disclaimer(self) -> str:
        return (
            "RESEARCH PROTOTYPE ONLY: The ADRAB Surgical Complexity Scoring Engine provides "
            "independent, rule-based criteria profiling of the technical extent and difficulty of maxillofacial "
            "surgery. It makes NO claim of autonomous clinical accuracy or surgeon replacement. Calculating "
            "an unvalidated composite numerical score or letter grade is strictly prohibited pending formal "
            "multidisciplinary consensus validation."
        )
