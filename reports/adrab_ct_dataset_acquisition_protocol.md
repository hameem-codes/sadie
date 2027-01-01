# ADRAB: Craniomaxillofacial CT Dataset Sourcing & De-Identification Protocol
### Governance, Privacy Compliance, Pre-Ingestion Checklist, and Phase 07B Technical Acceptance

**Document Identifier:** `PROT-CT-DATA-ADRAB-v1.0`  
**Effective Date:** 2026-11-17  
**Governance Authority:** ADRAB Project Lead  
**Technical Implementation Lead:** Person B (`workstream/postop-engine`)  
**Clinical Oversight Lead:** Person A (`workstream/clinical-rubric`)  
**Compliance Standard:** HIPAA Safe Harbor (45 CFR § 164.514(b)(2)), DICOM PS 3.15 Annex E (Basic Application Level Confidentiality Profile), GDPR Art. 9 Research Exemption (where applicable)  
**Safety Mandate:** **Do Not Acquire, Download, Stage, or Process Any Real Patient Scan Until All Checklists Receive Formal Project Lead Approval**

---

## 1. Executive Summary & Purpose

Execution of **Phase 07B** (Real Authorized Trauma CT Processing and Volumetric Extraction) requires a high-resolution, volumetric computed tomography (CT) scan of an adult craniomaxillofacial (CMF) trauma injury. 

While Phase 07A (Software Infrastructure, Headless Launcher & Schema Adapter) has been fully software-verified with 14 passing unit tests and Slicer 5.12.4 probed `READY`, **zero real patient data has been introduced into the repository**. 

The purpose of this protocol is to define the exact legal, institutional, technical, and privacy conditions that must be fulfilled before a single CT scan volume is permitted into `data/input/`.

---

## 2. Institutional and Legal Authorization Requirements

Prior to sourcing or transferring any imaging data to the ADRAB development environment, one of the two following formal pathways must be established and documented:

### Pathway A: Open-Access Research Repository (Recommended Prototype Path)
1. **Certified Repository:** Data sourced exclusively from an established, publicly accessible biomedical imaging archive with a verified open-access research license (e.g., The Cancer Imaging Archive [TCIA], NIH/NCI imaging collections, or open CMF trauma benchmarking challenges).
2. **Permissive Licensing:** Sourced under a permissive open license (such as Creative Commons Attribution [CC-BY 3.0/4.0] or Open Database License [ODbL]) explicitly authorizing computational research, algorithmic benchmarking, and secondary non-clinical analysis.
3. **Repository De-Identification Attestation:** Sourcing documentation must confirm that the hosting repository executed primary institutional de-identification under institutional ethics oversight prior to public deposition.

### Pathway B: Institutional Clinical Partner Transfer (Clinical Retrospective Path)
1. **Institutional Review Board (IRB) / Ethics Committee Determination:** Formal IRB or Ethics Committee determination granting:
   - Specific research protocol approval for secondary analysis of retrospective maxillofacial trauma imaging; OR
   - Formal written designation of **IRB-Exempt Research** under 45 CFR § 46.104(d)(4) (secondary research use of identifiable private information or biospecimens where information is recorded without identifiers).
2. **Data Transfer Agreement (DTA):** A bilateral Institutional Data Transfer Agreement or Material Transfer Agreement (MTA) executed between the clinical provider institution and the ADRAB Project Lead, explicitly governing:
   - Scope of computational analysis.
   - Strict non-reidentification covenants.
   - Non-redistribution to third parties.
   - Security, access, and destruction terms.

---

## 3. Patient Consent or Applicable Legal Basis

Depending on the jurisdiction of data origin, one of the following legal bases must be formally confirmed and logged:

1. **United States (HIPAA):**
   - Sourced data must qualify as a **De-Identified Health Information Set** under the HIPAA Privacy Rule (45 CFR § 164.514(a)–(b)), whereby health information is not individually identifiable and is rendered exempt from HIPAA restrictions; OR
   - Sourced under a formal Institutional Review Board (IRB) or Privacy Board **Waiver of Patient Authorization** under 45 CFR § 164.512(i).
2. **European Union / UK (GDPR):**
   - Sourced data must be either fully anonymized (falling outside the material scope of GDPR per Recital 26); OR
   - Processed under Article 6(1)(e)/(f) legitimate research interest combined with Article 9(2)(j) scientific research exemption, supported by documented Data Protection Impact Assessment (DPIA) safeguards.

---

## 4. DICOM De-Identification Protocol (HIPAA Safe Harbor & PS 3.15)

Prior to entering `data/input/`, every imaging volume must undergo multi-pass de-identification following the **DICOM PS 3.15 Annex E Basic Application Level Confidentiality Profile**.

### 4.1 Safe Harbor 18 Identifier Stripping Checklist
The following 18 direct and indirect identifiers must be completely removed, replaced with pseudonyms, or zero-filled:

| Safe Harbor Identifier Category | DICOM Data Element Tags | Required Pre-Ingestion Action |
| :--- | :--- | :--- |
| **Patient Name** | `(0010,0010)` | Replace with synthetic pseudonym (`CASE-CT01`). |
| **Patient ID / Medical Record Number (MRN)** | `(0010,0020)` | Replace with synthetic pseudonym (`CASE-CT01`). |
| **Patient Birth Date & Exact Age** | `(0010,0030)`, `(0010,1010)` | Wipe birth date; replace age with broad band (e.g. `045Y`). |
| **All Service / Scan Dates & Times** | `(0008,0020)`, `(0008,0021)`, `(0008,0030)`, `(0008,0031)` | Offset dates by random constant interval or clear entirely. |
| **Accession & Study Numbers** | `(0008,0050)`, `(0020,0010)` | Clear or replace with synthetic research IDs. |
| **Referring / Ordering Physician Names** | `(0008,0090)`, `(0008,1050)` | Wipe entirely. |
| **Operator / Radiologist / Technician Names** | `(0008,1060)`, `(0008,1070)` | Wipe entirely. |
| **Institution Name & Address** | `(0008,0080)`, `(0008,0081)` | Wipe or replace with `"RESEARCH_INSTITUTION"`. |
| **Station / Scanner Serial Number** | `(0008,1000)`, `(0018,1000)` | Wipe entirely. |
| **Study / Series / Frame of Reference UIDs** | `(0020,000D)`, `(0020,000E)`, `(0020,0052)` | Re-hash using one-way cryptographic SHA-256 with root UID prefix. |
| **Medical Device Serial Numbers** | `(0018,1000)`, `(0018,1002)` | Wipe entirely. |
| **Patient Physical Details (Weight, Size, History)**| `(0010,1020)`, `(0010,1030)`, `(0010,21B0)` | Wipe entirely. |
| **Free-Text Comments & Protocol Notes** | `(0008,1030)`, `(0008,103E)`, `(0020,4000)` | Replace with standardized research protocol descriptor. |
| **Private Vendor Tags (Shadow Groups)** | Odd-numbered groups `(gggg,eeee)` where `gggg % 2 == 1` | **Strip all private creator tags unconditionally.** |

---

## 5. Protected Health Information (PHI) Inspection Protocol

Before any file is copied into the working repository, an independent automated verification check must execute.

### 5.1 Automated Script Inspection Standard
A dedicated pre-ingestion audit script (`scripts/audit_dicom_deidentification.py`) will be executed against the candidate scan folder:
1. **Metadata Header Audit:** Iterates through every DICOM element in every `.dcm` slice. The script fails with a nonzero exit code if any forbidden tag contains text matching non-pseudonymous patterns or common name/date formats.
2. **Patient ID Regex Enforcement:** Confirms that `PatientID` strictly conforms to the ADRAB case regex:
   $$^{\wedge}\text{CASE}-[A\text{-}Z0\text{-}9]\{4,12\}\$$
3. **Burned-In Annotation Verification:** Checks tag `(0028,0301)` (*Burned In Annotation*). If present and not explicitly set to `"NO"`, the scan must undergo visual slice inspection across all planar axes to ensure patient identifiers are not rendered onto the pixel matrix.

---

## 6. Technical Specifications for Candidate Scans (Phase 07B Suitability)

To guarantee that the candidate CT scan volume processes reliably through 3D Slicer and yields clinically meaningful 3D surface models, the scan must meet the following technical criteria:

| Parameter | Required Technical Specification | Clinical / Computational Rationale |
| :--- | :--- | :--- |
| **Anatomical Coverage** | Complete midface and mandible (vertex to hyoid bone; lateral skull borders intact). | Required for bilateral ZMC surface distance mapping and mandibular continuity. |
| **Slice Thickness** | $\le 1.25\text{ mm}$ (contiguous, non-overlapping). Max limit: $1.5\text{ mm}$. | Per `DEC-06`, slices $> 1.5\text{ mm}$ trigger partial-volume stair-stepping artifacts in 3D VTK meshing. |
| **Reconstruction Kernel** | Bone or Sharp kernel (e.g. `H60s`, `B60f`, `FC30`). | Soft tissue kernels blur fine orbital floor and thin buttress bone borders. |
| **Gantry Tilt** | $0^\circ$ (Zero gantry tilt). | Gantry tilt causes volumetric shearing during standard VTK coordinate transform. |
| **Format** | Standard contiguous DICOM series (directory of `.dcm` files) OR uncompressed NRRD (`.nrrd`). | Fully supported natively by 3D Slicer MRML scene loader. |
| **Pathology Profile** | Representative adult facial bone trauma (e.g., displaced ZMC fracture or orbital blowout defect). | Required to benchmark non-destructive surface extraction against post-traumatic anatomy. |

---

## 7. Data Access Control, Storage, and Git Boundary Protection

1. **Storage Path:** Candidate scans will reside solely in `data/input/<CASE_ID>/`.
2. **Git Tracking Prohibition:** The repository root `.gitignore` explicitly enforces:
   ```gitignore
   data/input/*
   !data/input/.gitkeep
   ```
   **Under zero circumstances will imaging scan binaries (`.dcm`, `.nrrd`, `.nii`, `.zip`) be added to Git staging or committed to repository packfiles.**
3. **Access Permissions:** Staged data is accessible in local read-only mode by `slicer_launcher.py`. Subprocesses run with non-destructive permissions: input volumes are never overwritten, modified, or re-saved.
4. **Retention & Disposal:** Candidate test volumes will be retained in `data/input/` only for the duration of the developmental benchmarking phase (Weeks 3–8). Upon project conclusion, non-public scans will be securely purged in compliance with institutional DTA disposal schedules.

---

## 8. Pre-Ingestion Sign-Off Checklist

Before any CT scan volume is copied into `data/input/`, the Project Lead must review and execute this checklist:

```
[ ] STEP 1: Sourcing Provenance Verified
    Source: [ Open-Access Repository / Institutional DTA ]
    Identifier / Accession Reference: [ ________________________ ]

[ ] STEP 2: Legal & Institutional Basis Confirmed
    Documentation on file: [ IRB Exemption / DTA / Permissive Open License ]
    Confirmation of zero commercial copyright encumbrances.

[ ] STEP 3: Safe Harbor De-Identification Verified
    All 18 Safe Harbor tags stripped or replaced with CASE-xxxx pseudonyms.
    All private vendor shadow tags (odd groups) completely removed.
    Tag (0028,0301) Burned-In Annotation verified as NO.

[ ] STEP 4: Technical Imaging Quality Cleared
    Slice thickness <= 1.25 mm confirmed.
    Zero gantry tilt confirmed.
    Bone reconstruction kernel verified.

[ ] STEP 5: Repository Boundary Confirmed
    Verified data/input/ is ignored by Git (.gitignore active).
    Verified git status shows zero untracked imaging binaries before run.
```

---

## 9. Technical Acceptance Criteria for Phase 07B

Phase 07B will transition from **BLOCKED** to **ACCEPTED** only when the following four conditions are verifiably met:

1. **Successful Headless Execution:** `scripts/slicer/slicer_launcher.py` executes `inspect_ct_volume.py` and `export_bone_surface.py` against the staged CT volume without crashes, timeouts, or manual GUI intervention (exit code 0).
2. **Surface Model Generation:** Produces a valid, non-empty 3D bone surface model (`data/output/bone_surface_mesh.stl` or `.vtk`) with positive triangle/vertex counts verified via VTK API.
3. **Interface Contract Compliance:** Emits metadata conforming strictly to `schemas/imaging_evidence_output.schema.json`.
4. **Zero Leaked Clinical Grades:** The output JSON contains purely physical and geometric measurements (bounding box, slice count, spacing, surface area, volume delta) with **strictly zero clinical pass/fail, outcome grades, or automated quality ratings**.
