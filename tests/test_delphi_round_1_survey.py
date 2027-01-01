import json
import os
import pytest

SURVEY_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'data', 'surveys', 'delphi_round_1_items.json')

@pytest.fixture(scope="module")
def survey_data():
    assert os.path.exists(SURVEY_PATH), f"Survey file does not exist at {SURVEY_PATH}"
    with open(SURVEY_PATH, 'r', encoding='utf-8') as f:
        data = json.load(f)
    return data

def test_delphi_survey_json_syntax_and_metadata(survey_data):
    """Verify that survey JSON contains required top-level metadata and protocol links."""
    assert "survey_metadata" in survey_data
    assert "items" in survey_data
    
    meta = survey_data["survey_metadata"]
    assert meta["survey_id"] == "ADRAB-DELPHI-R1"
    assert meta["total_items"] == 35
    assert len(meta["modules"]) == 3
    assert "consensus_definition" in meta
    assert "response_scale" in meta

def test_delphi_survey_item_count_and_unique_ids(survey_data):
    """Verify that exactly 35 items exist and all item_ids are unique and sequentially ordered."""
    items = survey_data["items"]
    assert len(items) == 35, f"Expected exactly 35 items, found {len(items)}"
    
    item_ids = [item["item_id"] for item in items]
    assert len(item_ids) == len(set(item_ids)), "Duplicate item_id detected in survey items"
    
    expected_ids = [f"DELPHI-Q{i:02d}" for i in range(1, 36)]
    assert item_ids == expected_ids, "Item IDs do not match expected sequential order DELPHI-Q01 to DELPHI-Q35"

def test_delphi_survey_required_fields(survey_data):
    """Verify that every survey item contains all mandatory schema properties."""
    required_keys = {
        "item_id", "module_id", "module_name", "domain_id", "domain_name",
        "mapped_factor_id", "open_decision_id", "question_text", "clinical_context",
        "proposed_rule_or_threshold", "evidence_status", "evidence_citations"
    }
    for item in survey_data["items"]:
        missing = required_keys - set(item.keys())
        assert not missing, f"Item {item.get('item_id')} missing keys: {missing}"
        assert len(item["question_text"].strip()) > 20, f"Question text too short in {item['item_id']}"
        assert len(item["clinical_context"].strip()) > 20, f"Clinical context too short in {item['item_id']}"
        assert len(item["evidence_citations"]) >= 1, f"No citations provided for {item['item_id']}"

def test_delphi_survey_module_partitioning(survey_data):
    """Verify that items are partitioned correctly across the 3 clinical modules."""
    items = survey_data["items"]
    mod1 = [i for i in items if i["module_id"] == "MOD-01"]
    mod2 = [i for i in items if i["module_id"] == "MOD-02"]
    mod3 = [i for i in items if i["module_id"] == "MOD-03"]
    
    assert len(mod1) == 15, f"Module 1 expected 15 items, found {len(mod1)}"
    assert len(mod2) == 11, f"Module 2 expected 11 items, found {len(mod2)}"
    assert len(mod3) == 9, f"Module 3 expected 9 items, found {len(mod3)}"
    assert len(mod1) + len(mod2) + len(mod3) == 35

def test_delphi_survey_factor_mappings_and_citations(survey_data):
    """Verify that mapped_factor_id adheres to canonical ADRAB ID conventions."""
    valid_prefixes = ("RUB-CRIT-", "COMPLEX-CRIT-", "SYS-ARCH-", "SYS-IMG-", "SYS-INT-")
    for item in survey_data["items"]:
        fid = item["mapped_factor_id"]
        assert any(fid.startswith(p) for p in valid_prefixes), (
            f"Item {item['item_id']} has unrecognized factor ID prefix: {fid}"
        )

def test_delphi_survey_unvalidated_thresholds_marked_proposed(survey_data):
    """Verify that unvalidated candidate thresholds are explicitly qualified as PROPOSED."""
    for item in survey_data["items"]:
        if item["evidence_status"] == "PROPOSED_CANDIDATE_THRESHOLD":
            assert "PROPOSED" in item["proposed_rule_or_threshold"], (
                f"Item {item['item_id']} marked as candidate threshold but missing 'PROPOSED' qualifier"
            )

def test_delphi_survey_open_decisions_traceability(survey_data):
    """Verify that open decisions DEC-01 through DEC-06 are covered in the survey."""
    open_decisions_found = {
        item["open_decision_id"]
        for item in survey_data["items"]
        if item["open_decision_id"] is not None
    }
    for dec_id in ["DEC-01", "DEC-02", "DEC-03", "DEC-04", "DEC-05", "DEC-06"]:
        assert dec_id in open_decisions_found, f"Open decision {dec_id} not mapped in any survey item"

def test_delphi_survey_review_log_csv_integrity(survey_data):
    """Verify that the survey review log CSV matches the 35 survey items exactly."""
    import csv
    log_path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'data', 'surveys', 'delphi_round_1_review_log.csv')
    assert os.path.exists(log_path), f"Review log CSV missing at {log_path}"
    
    with open(log_path, 'r', encoding='utf-8') as f:
        reader = list(csv.DictReader(f))
    
    assert len(reader) == 35, f"Expected 35 rows in review log, found {len(reader)}"
    log_ids = [r["item_id"] for r in reader]
    survey_ids = [i["item_id"] for i in survey_data["items"]]
    assert log_ids == survey_ids, "Item IDs in review log CSV do not match survey JSON"
    
    # Verify recommended response formats are documented
    dual_format_items = [r["item_id"] for r in reader if r["format_suitability"] == "RECOMMEND_DUAL_FORMAT"]
    assert len(dual_format_items) == 9, f"Expected 9 dual-format items, found {len(dual_format_items)}"

def test_delphi_governance_decision_dockets_exist():
    """Verify that Phase 11 decision review reports exist and contain all 5 decision items."""
    base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    docket_path = os.path.join(base_dir, 'reports', 'phase_11_project_lead_decisions.md')
    review_path = os.path.join(base_dir, 'reports', 'phase_11_protocol_decision_review.md')
    
    assert os.path.exists(docket_path), f"Decision docket missing at {docket_path}"
    assert os.path.exists(review_path), f"Protocol review missing at {review_path}"
    
    docket_content = open(docket_path, 'r', encoding='utf-8').read()
    for d_id in ["DEC-DELPHI-01", "DEC-DELPHI-02", "DEC-DELPHI-03", "DEC-DELPHI-04", "DEC-DELPHI-05"]:
        assert d_id in docket_content, f"Decision {d_id} not found in {docket_path}"
        assert "PENDING PROJECT LEAD APPROVAL" in docket_content, f"Decision {d_id} must remain pending approval"

def test_delphi_methodology_evidence_audit_integrity():
    """Verify the Phase 11 methodology evidence audit report and reference log CSV."""
    import csv
    base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    audit_report_path = os.path.join(base_dir, 'reports', 'phase_11_delphi_methodology_evidence_audit.md')
    ref_log_path = os.path.join(base_dir, 'data', 'surveys', 'phase_11_methodology_reference_log.csv')
    
    assert os.path.exists(audit_report_path), f"Audit report missing at {audit_report_path}"
    assert os.path.exists(ref_log_path), f"Reference log CSV missing at {ref_log_path}"
    
    audit_content = open(audit_report_path, 'r', encoding='utf-8').read()
    assert "CORR-01" in audit_content, "Retraction and correction register missing from audit report"
    assert "Diamond IR, Grant RC" in audit_content, "Key reference Diamond 2014 missing from audit report"
    
    with open(ref_log_path, 'r', encoding='utf-8') as f:
        reader = list(csv.DictReader(f))
        
    assert len(reader) == 14, f"Expected 14 methodology references, found {len(reader)}"
    ref_ids = [r["reference_id"] for r in reader]
    expected_ids = [f"REF-METH-{i:02d}" for i in range(1, 15)]
    assert ref_ids == expected_ids, f"Reference IDs do not match expected sequence: {ref_ids}"
    
    # Check field completeness
    for r in reader:
        assert r["citation"], f"Missing citation in {r['reference_id']}"
        assert r["actual_published_finding"], f"Missing actual published finding in {r['reference_id']}"
        assert r["evidence_status"] in ["VERIFIED_LITERATURE", "PARTIALLY_VERIFIED_AND_CORRECTED", "PROJECT_PROPOSAL"], f"Invalid evidence status in {r['reference_id']}"

def test_delphi_final_decision_brief_integrity():
    """Verify that the Phase 11 Final Decision Brief exists and maintains proper governance structure."""
    base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    brief_path = os.path.join(base_dir, 'reports', 'phase_11_final_decision_brief.md')
    assert os.path.exists(brief_path), f"Final decision brief missing at {brief_path}"
    
    brief_content = open(brief_path, 'r', encoding='utf-8').read()
    for d_id in ["DEC-DELPHI-01", "DEC-DELPHI-02", "DEC-DELPHI-03", "DEC-DELPHI-04", "DEC-DELPHI-05"]:
        assert d_id in brief_content, f"Decision {d_id} not found in {brief_path}"
        assert "PENDING APPROVAL" in brief_content or "PENDING PROJECT LEAD APPROVAL" in brief_content, f"Decision {d_id} must remain pending in decision brief"
        
    assert "TIER 1" in brief_content, "Tier 1 Epistemology missing from decision brief"
    assert "TIER 2" in brief_content, "Tier 2 Epistemology missing from decision brief"
    assert "TIER 3" in brief_content, "Tier 3 Epistemology missing from decision brief"
    assert "CORR-01" in brief_content, "Retraction register missing from decision brief"




