export const LAST_WORKSPACE_COOKIE = "nf_last_ws";

/** Niches that hold patient-like records: they show a "not a certified EHR" notice (PRD §9 Privacy). */
export const CLINICAL_NICHES: readonly string[] = ["dental", "medical"];
export const CLINICAL_NOTICE =
  "NicheFlow is not a certified electronic health record (EHR). Keep clinical notes, diagnoses and treatment records in your clinical system.";
