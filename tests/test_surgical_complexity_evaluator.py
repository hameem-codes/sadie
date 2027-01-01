"""
Unit Test Suite for Surgical Complexity Evaluator Engine
ADRAB Project — Surgical Complexity Assessment

Verifies:
1. Evaluator evaluates all 9 surgical complexity criteria independently.
2. Refusal to compute unvalidated scalar composite scores, letter grades, or percentages.
3. Explicit detection of missing data (missing inputs flagged, never treated as zero).
4. Detection of contradictory operative documentation (e.g. 3 plates with 0 screws, or none + complication).
5. Explicit handling of cases with insufficient information to calculate a defensible profile.
6. Decoupling of complexity from outcome:
   - Case SC04: Complex multi-bone reconstruction with flawless recovery retains high complexity.
   - Case SC05: Simple single-bone surgery with severe late complication retains low complexity.
7. Verification of all 12 synthetic cases against the external fixture fixture/surgical_complexity_expected_results.json.
8. Deterministic output reproducibility.
"""

import os
import json
import unittest

from src.surgical_complexity_evaluator import (
    SurgicalComplexityEvaluator,
    STATUS_ASSESSABLE,
    STATUS_INSUFFICIENT_DATA,
    STATUS_CONFLICTING_EVIDENCE,
    STATUS_HUMAN_REVIEW_REQUIRED,
    STATUS_NOT_APPLICABLE,
    VALID_CRITERION_STATUSES,
    RUBRIC_VERSION
)
from src.synthetic_surgical_complexity_generator import (
    generate_all_surgical_complexity_cases,
    SYNTHETIC_COMPLEXITY_DIR
)


class TestSurgicalComplexityEvaluator(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        cls.evaluator = SurgicalComplexityEvaluator()
        # Ensure cases are generated
        generate_all_surgical_complexity_cases()

        # Load fixture
        fixture_path = os.path.join(
            os.path.dirname(__file__),
            "fixtures",
            "surgical_complexity_expected_results.json"
        )
        with open(fixture_path, "r", encoding="utf-8") as f:
            cls.expected_fixtures = json.load(f)

        # Load cases from data directory
        cls.case_dict = {}
        for fname in sorted(os.listdir(SYNTHETIC_COMPLEXITY_DIR)):
            if fname.endswith(".json"):
                fpath = os.path.join(SYNTHETIC_COMPLEXITY_DIR, fname)
                with open(fpath, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    cid = data["case_metadata"]["pseudonymous_case_id"]
                    cls.case_dict[cid] = data

    def test_all_12_cases_loaded(self):
        """Verifies that at least 12 synthetic cases are loaded and evaluated."""
        self.assertGreaterEqual(len(self.case_dict), 12)
        for i in range(1, 13):
            cid = f"CASE-SC{i:02d}"
            self.assertIn(cid, self.case_dict, f"Missing {cid}")

    def test_nine_criteria_evaluated_independently(self):
        """Verifies that evaluator returns independent profiles for all 9 criteria without aggregation."""
        case = self.case_dict["CASE-SC01"]
        res = self.evaluator.evaluate_case(case)

        self.assertEqual(res["rubric_version"], RUBRIC_VERSION)
        self.assertFalse(res["composite_score_calculated"])
        self.assertIsNone(res["composite_score"])
        self.assertEqual(res["composite_score_status"], "PROHIBITED_UNVALIDATED_PARALLEL_PROFILES_ONLY")

        expected_criteria = [f"COMPLEX-CRIT-{i:02d}" for i in range(1, 10)]
        self.assertEqual(sorted(list(res["criteria_profiles"].keys())), sorted(expected_criteria))

        for cid, prof in res["criteria_profiles"].items():
            self.assertEqual(prof["criterion_id"], cid)
            self.assertIn(prof["status"], VALID_CRITERION_STATUSES)
            self.assertIn("complexity_tier", prof)
            self.assertIn("evidence_ids", prof)
            self.assertIn("missing_inputs", prof)
            self.assertIn("human_review_flag", prof)

    def test_clinical_decoupling_complex_surgery_with_good_outcome(self):
        """
        CASE-SC04: Complex multi-bone computer-guided reconstruction with perfect recovery.
        Asserts that surgical complexity remains high and is not attenuated by the good outcome.
        """
        case = self.case_dict["CASE-SC04"]
        res = self.evaluator.evaluate_case(case)

        c1 = res["criteria_profiles"]["COMPLEX-CRIT-01"]
        c3 = res["criteria_profiles"]["COMPLEX-CRIT-03"]
        c5 = res["criteria_profiles"]["COMPLEX-CRIT-05"]

        self.assertEqual(c1["complexity_tier"], "HIGH_COMPLEXITY_SKELETAL_INJURY")
        self.assertEqual(c3["complexity_tier"], "LEVEL_4_ADVANCED_COMPUTER_GUIDED")
        self.assertEqual(c5["complexity_tier"], "HEAVY_HARDWARE_BURDEN")
        self.assertFalse(res["composite_score_calculated"])

    def test_clinical_decoupling_simple_surgery_with_adverse_outcome(self):
        """
        CASE-SC05: Simple single-bone surgery with subsequent severe osteomyelitis / plate removal.
        Asserts that surgical complexity remains low and is not conflated with the late complication.
        """
        case = self.case_dict["CASE-SC05"]
        res = self.evaluator.evaluate_case(case)

        c1 = res["criteria_profiles"]["COMPLEX-CRIT-01"]
        c2 = res["criteria_profiles"]["COMPLEX-CRIT-02"]
        c5 = res["criteria_profiles"]["COMPLEX-CRIT-05"]

        self.assertEqual(c1["complexity_tier"], "MODERATE_COMPLEXITY_SKELETAL_INJURY")
        self.assertEqual(c2["complexity_tier"], "MONOSTOTIC_SINGLE_COMPARTMENT_SURGERY")
        self.assertEqual(c5["complexity_tier"], "LOW_HARDWARE_BURDEN")
        self.assertEqual(res["criteria_profiles"]["COMPLEX-CRIT-09"]["complexity_tier"], "UNEVENTFUL_INTRAOPERATIVE_COURSE")

    def test_missing_data_not_silently_zeroed(self):
        """
        CASE-SC06: Missing hardware logs and operative duration.
        Asserts that missing data is explicitly flagged as INSUFFICIENT_DATA and human review is requested.
        """
        case = self.case_dict["CASE-SC06"]
        res = self.evaluator.evaluate_case(case)

        c5 = res["criteria_profiles"]["COMPLEX-CRIT-05"]
        c8 = res["criteria_profiles"]["COMPLEX-CRIT-08"]

        self.assertEqual(c5["status"], STATUS_INSUFFICIENT_DATA)
        self.assertEqual(c8["status"], STATUS_INSUFFICIENT_DATA)
        self.assertTrue(res["human_review_required"])
        self.assertGreater(len(res["missing_inputs"]), 0)

    def test_conflicting_evidence_detection(self):
        """
        CASE-SC07: Contradictory hardware and intraoperative logs.
        Asserts that CONFLICTING_OPERATIVE_EVIDENCE status is emitted with human review flag.
        """
        case = self.case_dict["CASE-SC07"]
        res = self.evaluator.evaluate_case(case)

        self.assertEqual(res["evaluation_status"], "CONFLICTING_OPERATIVE_EVIDENCE")
        self.assertTrue(res["human_review_required"])
        self.assertEqual(res["criteria_profiles"]["COMPLEX-CRIT-05"]["status"], STATUS_CONFLICTING_EVIDENCE)
        self.assertEqual(res["criteria_profiles"]["COMPLEX-CRIT-09"]["status"], STATUS_CONFLICTING_EVIDENCE)

    def test_insufficient_information_case_rejection(self):
        """
        CASE-SC09: Severely depleted record.
        Asserts that overall evaluation status is INSUFFICIENT_DATA_FOR_DEFENSIBLE_PROFILE.
        """
        case = self.case_dict["CASE-SC09"]
        res = self.evaluator.evaluate_case(case)

        self.assertEqual(res["evaluation_status"], "INSUFFICIENT_DATA_FOR_DEFENSIBLE_PROFILE")
        self.assertTrue(res["human_review_required"])

    def test_severe_intraoperative_complication_handling(self):
        """
        CASE-SC08: Internal maxillary artery hemorrhage requiring packing and transfusion.
        Asserts that Criterion 9 flags the acute crisis and human review is recommended.
        """
        case = self.case_dict["CASE-SC08"]
        res = self.evaluator.evaluate_case(case)

        c9 = res["criteria_profiles"]["COMPLEX-CRIT-09"]
        self.assertEqual(c9["complexity_tier"], "CRITICAL_INTRAOPERATIVE_EVENT_OR_UNPLANNED_INTERVENTION")
        self.assertTrue(c9["human_review_flag"])
        self.assertTrue(res["human_review_required"])

    def test_fixture_validation_across_all_cases(self):
        """
        Validates all 12 cases against expected results in test fixture.
        """
        for cid, expected in self.expected_fixtures.items():
            case = self.case_dict[cid]
            res = self.evaluator.evaluate_case(case)

            self.assertEqual(
                res["evaluation_status"],
                expected["expected_evaluation_status"],
                f"Mismatch in evaluation status for {cid}"
            )
            self.assertEqual(res["composite_score_calculated"], expected["expected_composite_calculated"])
            self.assertEqual(res["human_review_required"], expected["expected_human_review_required"])

            if "expected_criteria_tiers" in expected:
                for crit_id, exp_tier in expected["expected_criteria_tiers"].items():
                    actual_tier = res["criteria_profiles"][crit_id]["complexity_tier"]
                    self.assertEqual(
                        actual_tier,
                        exp_tier,
                        f"Tier mismatch in {cid} for {crit_id}: expected {exp_tier}, got {actual_tier}"
                    )

    def test_deterministic_reproducibility(self):
        """Verifies that running evaluator twice on the same case gives identical results."""
        case = self.case_dict["CASE-SC03"]
        res1 = self.evaluator.evaluate_case(case)
        res2 = self.evaluator.evaluate_case(case)

        self.assertEqual(json.dumps(res1, sort_keys=True), json.dumps(res2, sort_keys=True))

    def test_adversarial_same_operation_different_wording(self):
        """
        Adversarial test: Asserts that identical surgical procedures and approaches
        described with clinical synonyms produce 100% identical criterion profiles.
        """
        import copy
        base_case = copy.deepcopy(self.case_dict["CASE-SC01"])

        # Case A: Canonical uppercase enums
        case_a = copy.deepcopy(base_case)
        case_a["operative_details"]["procedures_performed"] = ["OPEN_REDUCTION_INTERNAL_FIXATION"]
        case_a["operative_details"]["surgical_approaches"] = ["CORONAL_BICORONAL"]
        case_a["operative_details"]["reduction_complexity"] = "OPEN_DIRECT_ANATOMIC_SIMPLE"
        case_a["fracture_characterization"]["documented_severity"] = "DISPLACED_NON_COMMINUTED"

        # Case B: Alternative clinical terminology & casing
        case_b = copy.deepcopy(base_case)
        case_b["operative_details"]["procedures_performed"] = ["ORIF"]
        case_b["operative_details"]["surgical_approaches"] = ["bicoronal"]
        case_b["operative_details"]["reduction_complexity"] = "open direct"
        case_b["fracture_characterization"]["documented_severity"] = "displaced non comminuted"

        res_a = self.evaluator.evaluate_case(case_a)
        res_b = self.evaluator.evaluate_case(case_b)

        self.assertEqual(res_a["evaluation_status"], res_b["evaluation_status"])
        for cid in ["COMPLEX-CRIT-01", "COMPLEX-CRIT-03", "COMPLEX-CRIT-04", "COMPLEX-CRIT-07"]:
            self.assertEqual(
                res_a["criteria_profiles"][cid]["complexity_tier"],
                res_b["criteria_profiles"][cid]["complexity_tier"],
                f"Synonym divergence in {cid}"
            )

    def test_adversarial_hardware_counts_conflict_with_operative_notes(self):
        """
        Adversarial test: Detects discrepancies between operative narrative and hardware inventory.
        """
        import copy
        # Conflict 1: Open internal fixation documented, but 0 plates and 0 screws
        case1 = copy.deepcopy(self.case_dict["CASE-SC01"])
        case1["operative_details"]["procedures_performed"] = ["OPEN_REDUCTION_INTERNAL_FIXATION"]
        case1["hardware_inventory"]["hardware_documented"] = True
        case1["hardware_inventory"]["plate_count"] = 0
        case1["hardware_inventory"]["screw_count"] = 0
        case1["hardware_inventory"]["mesh_implant_count"] = 0
        res1 = self.evaluator.evaluate_case(case1)
        self.assertEqual(res1["evaluation_status"], "CONFLICTING_OPERATIVE_EVIDENCE")
        self.assertTrue(res1["human_review_required"])
        self.assertTrue(any("CROSS_SECTION_DISCREPANCY" in f for f in res1["human_review_flags"]))

        # Conflict 2: Closed reduction only, but 4 plates and 16 screws recorded
        case2 = copy.deepcopy(self.case_dict["CASE-SC01"])
        case2["operative_details"]["procedures_performed"] = ["CLOSED_REDUCTION_IMF"]
        case2["hardware_inventory"]["hardware_documented"] = True
        case2["hardware_inventory"]["plate_count"] = 4
        case2["hardware_inventory"]["screw_count"] = 16
        res2 = self.evaluator.evaluate_case(case2)
        self.assertEqual(res2["evaluation_status"], "CONFLICTING_OPERATIVE_EVIDENCE")
        self.assertTrue(res2["human_review_required"])
        self.assertTrue(any("CROSS_SECTION_DISCREPANCY" in f for f in res2["human_review_flags"]))

        # Conflict 3: Hardware documented is False, but plate_count is 3
        case3 = copy.deepcopy(self.case_dict["CASE-SC01"])
        case3["hardware_inventory"]["hardware_documented"] = False
        case3["hardware_inventory"]["plate_count"] = 3
        case3["hardware_inventory"]["screw_count"] = 12
        res3 = self.evaluator.evaluate_case(case3)
        self.assertEqual(res3["evaluation_status"], "CONFLICTING_OPERATIVE_EVIDENCE")
        self.assertEqual(res3["criteria_profiles"]["COMPLEX-CRIT-05"]["status"], STATUS_CONFLICTING_EVIDENCE)

        # Conflict 4: Hardware documented is True, but plate_count is 2 and screw_count is None
        case4 = copy.deepcopy(self.case_dict["CASE-SC01"])
        case4["hardware_inventory"]["hardware_documented"] = True
        case4["hardware_inventory"]["plate_count"] = 2
        case4["hardware_inventory"]["screw_count"] = None
        res4 = self.evaluator.evaluate_case(case4)
        c5 = res4["criteria_profiles"]["COMPLEX-CRIT-05"]
        self.assertEqual(c5["status"], STATUS_INSUFFICIENT_DATA)
        self.assertTrue(any("screw_count" in m for m in c5["missing_inputs"]))
        self.assertTrue(res4["human_review_required"])

    def test_adversarial_operative_duration_missing_or_unusually_long(self):
        """
        Adversarial test: Asserts explicit missing duration handling and extreme duration safeguards.
        """
        import copy
        # Variant 1: Duration missing (None)
        case1 = copy.deepcopy(self.case_dict["CASE-SC01"])
        case1["intraoperative_events_and_resources"]["operative_duration_minutes"] = None
        res1 = self.evaluator.evaluate_case(case1)
        c8 = res1["criteria_profiles"]["COMPLEX-CRIT-08"]
        self.assertEqual(c8["status"], STATUS_INSUFFICIENT_DATA)
        self.assertEqual(c8["complexity_tier"], "UNDETERMINED_INSUFFICIENT_DATA")
        self.assertTrue(any("operative_duration_minutes" in m for m in c8["missing_inputs"]))
        self.assertTrue(res1["human_review_required"])

        # Variant 2: Unusually long duration (900 minutes / 15 hours)
        case2 = copy.deepcopy(self.case_dict["CASE-SC01"])
        case2["intraoperative_events_and_resources"]["operative_duration_minutes"] = 900
        res2 = self.evaluator.evaluate_case(case2)
        c8_2 = res2["criteria_profiles"]["COMPLEX-CRIT-08"]
        self.assertEqual(c8_2["complexity_tier"], "PROLONGED_HIGH_PHYSIOLOGICAL_STRESS")
        self.assertTrue(c8_2["human_review_flag"])
        self.assertIn("exceeds 12 hours", c8_2["human_review_reason"])
        self.assertTrue(res2["human_review_required"])

        # Variant 3: Negative duration (-45 minutes)
        case3 = copy.deepcopy(self.case_dict["CASE-SC01"])
        case3["intraoperative_events_and_resources"]["operative_duration_minutes"] = -45
        res3 = self.evaluator.evaluate_case(case3)
        self.assertEqual(res3["evaluation_status"], "CONFLICTING_OPERATIVE_EVIDENCE")
        self.assertEqual(res3["criteria_profiles"]["COMPLEX-CRIT-08"]["status"], STATUS_CONFLICTING_EVIDENCE)
        self.assertTrue(res3["human_review_required"])

    def test_adversarial_complex_operation_with_excellent_recovery(self):
        """
        Adversarial test: Asserts that an excellent postoperative recovery does NOT
        downgrade or alter surgical complexity metrics.
        """
        import copy
        case = copy.deepcopy(self.case_dict["CASE-SC03"])
        case["complexity_evaluation_audit"]["known_postoperative_outcome_reference"] = (
            "PERFECT_ANATOMIC_RESTORATION_ZERO_DIPLOPIA_FLAWLESS_RECOVERY"
        )
        res = self.evaluator.evaluate_case(case)

        # Complexity profiles must remain at their original high levels
        self.assertEqual(res["criteria_profiles"]["COMPLEX-CRIT-01"]["complexity_tier"], "HIGH_COMPLEXITY_SKELETAL_INJURY")
        self.assertEqual(res["criteria_profiles"]["COMPLEX-CRIT-02"]["complexity_tier"], "POLYSTOTIC_MULTI_COMPARTMENT_SURGERY")
        self.assertEqual(res["criteria_profiles"]["COMPLEX-CRIT-03"]["complexity_tier"], "LEVEL_4_COMPLEX_COMMINUTED_REASSEMBLY")
        self.assertEqual(res["criteria_profiles"]["COMPLEX-CRIT-05"]["complexity_tier"], "HEAVY_HARDWARE_BURDEN")
        self.assertIsNone(res["composite_score"])
        self.assertFalse(res["composite_score_calculated"])

    def test_adversarial_simple_operation_with_postoperative_complication(self):
        """
        Adversarial test: Asserts that a catastrophic late postoperative complication does NOT
        inflate or alter surgical complexity metrics.
        """
        import copy
        case = copy.deepcopy(self.case_dict["CASE-SC05"])
        case["complexity_evaluation_audit"]["known_postoperative_outcome_reference"] = (
            "SEVERE_NECROTIZING_FASCIITIS_REQUIRING_MANDIBULECTOMY_AND_FREE_FIBULA_FLAP"
        )
        res = self.evaluator.evaluate_case(case)

        # Complexity profiles must remain at low baseline
        self.assertEqual(res["criteria_profiles"]["COMPLEX-CRIT-01"]["complexity_tier"], "MODERATE_COMPLEXITY_SKELETAL_INJURY")
        self.assertEqual(res["criteria_profiles"]["COMPLEX-CRIT-02"]["complexity_tier"], "MONOSTOTIC_SINGLE_COMPARTMENT_SURGERY")
        self.assertEqual(res["criteria_profiles"]["COMPLEX-CRIT-05"]["complexity_tier"], "LOW_HARDWARE_BURDEN")
        self.assertEqual(res["criteria_profiles"]["COMPLEX-CRIT-09"]["complexity_tier"], "UNEVENTFUL_INTRAOPERATIVE_COURSE")
        self.assertIsNone(res["composite_score"])

    def test_adversarial_most_operative_details_missing(self):
        """
        Adversarial test: Confirms that a severely depleted case emits INSUFFICIENT_DATA_FOR_DEFENSIBLE_PROFILE
        and strictly refuses to produce rankings or composite scores.
        """
        import copy
        case = copy.deepcopy(self.case_dict["CASE-SC09"])
        res = self.evaluator.evaluate_case(case)

        self.assertEqual(res["evaluation_status"], "INSUFFICIENT_DATA_FOR_DEFENSIBLE_PROFILE")
        self.assertTrue(res["human_review_required"])
        self.assertIsNone(res["composite_score"])
        self.assertFalse(res["composite_score_calculated"])
        self.assertEqual(res["criteria_profiles"]["COMPLEX-CRIT-01"]["status"], STATUS_INSUFFICIENT_DATA)
        self.assertEqual(res["criteria_profiles"]["COMPLEX-CRIT-02"]["status"], STATUS_INSUFFICIENT_DATA)

    def test_adversarial_malformed_and_unsupported_inputs(self):
        """
        Adversarial test: Confirms fail-safe handling on malformed data, non-dict payloads,
        invalid types, and unsupported enum strings.
        """
        import copy
        # 1. Non-dict input
        res1 = self.evaluator.evaluate_case("NOT_A_DICTIONARY")
        self.assertEqual(res1["evaluation_status"], "REJECTED_INVALID_INPUT")
        self.assertTrue(res1["human_review_required"])

        # 2. String instead of numeric duration
        case2 = copy.deepcopy(self.case_dict["CASE-SC01"])
        case2["intraoperative_events_and_resources"]["operative_duration_minutes"] = "three hours"
        res2 = self.evaluator.evaluate_case(case2)
        self.assertEqual(res2["evaluation_status"], "REJECTED_INVALID_INPUT")
        self.assertTrue(any("operative_duration_minutes must be a number" in e for e in res2["validation_errors"]))

        # 3. Non-integer plate_count
        case3 = copy.deepcopy(self.case_dict["CASE-SC01"])
        case3["hardware_inventory"]["plate_count"] = "two plates"
        res3 = self.evaluator.evaluate_case(case3)
        self.assertEqual(res3["evaluation_status"], "REJECTED_INVALID_INPUT")

        # 4. Unsupported enum string
        case4 = copy.deepcopy(self.case_dict["CASE-SC01"])
        case4["fracture_characterization"]["documented_severity"] = "ROBOTIC_AI_SHATTERED"
        res4 = self.evaluator.evaluate_case(case4)
        self.assertEqual(res4["evaluation_status"], "REJECTED_INVALID_INPUT")
        self.assertTrue(any("Unsupported value for documented_severity" in e for e in res4["validation_errors"]))

        # 5. Completely empty soft tissue section
        case5 = copy.deepcopy(self.case_dict["CASE-SC01"])
        case5["soft_tissue_and_associated_injuries"] = {}
        res5 = self.evaluator.evaluate_case(case5)
        c6 = res5["criteria_profiles"]["COMPLEX-CRIT-06"]
        self.assertEqual(c6["status"], STATUS_INSUFFICIENT_DATA)
        self.assertEqual(c6["complexity_tier"], "UNDETERMINED_INSUFFICIENT_DATA")

        # 6. Completely empty intraoperative complications without NONE_DOCUMENTED
        case6 = copy.deepcopy(self.case_dict["CASE-SC01"])
        case6["intraoperative_events_and_resources"]["intraoperative_complications"] = []
        res6 = self.evaluator.evaluate_case(case6)
        c9 = res6["criteria_profiles"]["COMPLEX-CRIT-09"]
        self.assertEqual(c9["status"], STATUS_INSUFFICIENT_DATA)
        self.assertEqual(c9["complexity_tier"], "UNDETERMINED_INSUFFICIENT_DATA")

    def test_adversarial_no_misleading_ranking_or_unvalidated_grades(self):
        """
        Adversarial test: Asserts that across all test cases, the engine never produces
        a scalar summary score, percentage, or ranking grade.
        """
        for cid, case in self.case_dict.items():
            res = self.evaluator.evaluate_case(case)
            self.assertIsNone(res["composite_score"], f"Composite score emitted for {cid}")
            self.assertFalse(res["composite_score_calculated"])
            self.assertEqual(res["composite_score_status"], "PROHIBITED_UNVALIDATED_PARALLEL_PROFILES_ONLY")

    def test_reproducibility_repeated_runs(self):
        """
        Reproducibility test: Asserts byte-for-byte identical evaluation over 50 repeated executions.
        """
        case = self.case_dict["CASE-SC03"]
        initial_json = json.dumps(self.evaluator.evaluate_case(case), sort_keys=True)
        for _ in range(50):
            repeated_json = json.dumps(self.evaluator.evaluate_case(case), sort_keys=True)
            self.assertEqual(initial_json, repeated_json)

    def test_criterion_level_audit_traceability(self):
        """
        Traceability test: Asserts that every criterion profile in the output includes
        criterion_id, name, status, complexity_tier, evidence_ids, missing_inputs,
        human_review_flag, and rubric_version.
        """
        case = self.case_dict["CASE-SC01"]
        res = self.evaluator.evaluate_case(case)
        self.assertEqual(res["rubric_version"], RUBRIC_VERSION)

        for cid, prof in res["criteria_profiles"].items():
            self.assertEqual(prof["criterion_id"], cid)
            self.assertIn("name", prof)
            self.assertIn("status", prof)
            self.assertIn("complexity_tier", prof)
            self.assertIn("evidence_ids", prof)
            self.assertGreater(len(prof["evidence_ids"]), 0, f"Missing evidence_ids in {cid}")
            self.assertIn("missing_inputs", prof)
            self.assertIn("human_review_flag", prof)
            self.assertEqual(prof["rubric_version"], RUBRIC_VERSION)


if __name__ == "__main__":
    unittest.main()
