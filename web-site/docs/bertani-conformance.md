# NPH Companion: Bertani manuscript conformance

Basis: Raphael Bertani, *NPH Companion: Design of a Smartphone Based Triage Pathway for Idiopathic Normal Pressure Hydrocephalus in Senior Living Facilities*, supplied seven-page design/protocol draft, not a clinical validation report. The manuscript is intentionally not distributed with the source. This audit preserves the existing case schema, phase labels and scoring rules.

| Draft requirement | Current software | Limit or verification |
| --- | --- | --- |
| Staff triage to specialist review; resident age 60+ (lines 38–43) | Case workspace, visit phase, decision and composite report | Age is a scope criterion in the protocol, not an enforced access gate. No separate role/account or referral hand-off was verified. |
| Screening, pre-tap, post-tap (lines 44–46) | Per-record phase, phase-aware report and tests | Legacy baseline alias retained; nothing changes existing records. |
| Highest screening P2/P1; green and red flags (Table 1, lines 47–48) | Report uses maximum valid screening reading; manual, waveform and text-PDF paths | Table 1 says green ≤1.2 and red strictly above 1.4; the existing software uses red ≥1.4. Clarify the exact 1.40 boundary with Bertani. The existing threshold is unchanged; an intermediate reading never excludes iNPH. |
| Gait TUG and iNPHGS gait 0–4 (lines 49–52) | Sensor timing and manual entry; recorded severity separate from TUG | Synthetic motion and manual regression tests; physical phone sensors are not verified here. |
| Urinary severity, possible obstruction, residual and medications (lines 53–63) | Checklist, urgency/incontinence separation, obstruction and optional PVR, medication flags | Existing scoring regression checks include frequency and missing follow-up; preserve current grading. |
| Short screening and gated tap-test cognitive battery (lines 64–66) | Screening tools and separate tap-test phase | Verify exact routine duration in representative users; applicable instrument use terms remain a separate task. |
| DICOM and ventricular/sulcal features (Table 1) | Uncompressed DICOM viewer, calibrated/manual fields, optional analysis-server features | Compressed DICOM and full automated imaging need a configured server. Automated clinical segmentation and fidelity are not established by browser tests. |
| Standardized tap test and before/after change (Table 1) | Dedicated procedure record, paired gait and supporting metrics | Missing measurements are not a negative response; clinical procedure is not performed by software. |
| Decision and one specialist PDF (Table 1) | Review screen, composite report, browser Print / PDF and JSON export | Not autonomous diagnosis or a referral message; output is a local copy for review. |
| 28-day pathway target (lines 67–69) | Journey tracks screening to specialist date and now explicitly displays target status | A synthetic case is not evidence of a real waiting time or target attainment. |
| Ten synthetic cases; T3 incontinence regression (lines 70–73) | Scoring tests and four selectable sample cases in current web release | Four UI samples are not the ten original cases. No claim that all original case files were recovered. |
| Prospective STARD validation (lines 74–82) | No clinical outcome claimed by the development run | Sensitivity, specificity, predictive values, referral yield and clinical wait time need independently adjudicated patient-level study data; no clinical data used or bundled. |

## Run locally

From `frontend/`, run `npm ci`, `npm test`, then `npm run dev`. Use the synthetic reports in `src/tests/fixtures` in the brain4care PDF control. On-device extraction accepts explicitly labelled English and Portuguese positional text, leaves missing metrics blank and rejects conflicting readings. It does not perform OCR or infer unlabeled tables. A configured analysis server is a separate, deliberate upload option; manual input and waveform import remain available.
