export type JourneyStatus = 'IDLE' | 'RUNNING' | 'PASSED' | 'FAILED' | 'WARNING';

export type ActionType = 
  | 'INITIALIZE'
  | 'NAVIGATE'
  | 'DISMISS_COOKIE'
  | 'INSPECT_DOM'
  | 'EVALUATE_CTA'
  | 'VERIFY_FORM'
  | 'AUDIT_PDFS'
  | 'AI_REASONING'
  | 'VERIFY_PASS'
  | 'FLAG_ISSUE';

export interface TelemetryStep {
  id: string;
  timestamp: string;
  type: ActionType;
  title: string;
  detail: string;
  url?: string;
  elementFound?: string;
  isSelfHealed?: boolean;
  status: 'info' | 'success' | 'warning' | 'error';
  metadata?: Record<string, unknown>;
  thoughtProcess?: string;
}

export interface PdfAuditResult {
  url: string;
  text: string;
  status: number | 'NETWORK_ERROR' | 'TIMEOUT';
  isHealthy: boolean;
  reason?: string;
}

export interface FormAuditResult {
  formDetected: boolean;
  actionUrl?: string;
  method?: string;
  fields: Array<{
    name: string;
    type: string;
    required: boolean;
    label?: string;
  }>;
  hasSubmitButton: boolean;
  submitProhibitionGuarded: boolean;
}

export interface ContensisFinding {
  severity: 'CRITICAL' | 'WARNING' | 'OPPORTUNITY';
  title: string;
  location: string;
  impactOnStudent: string;
  suggestedFix: string;
  cmsLocationHint?: string;
}

export interface ExtractedPageData {
  title?: string;
  description?: string;
  headingText?: string;
  navigationLinksCount?: number;
  openDayEvents?: Array<{
    title: string;
    date?: string;
    bookingUrl?: string;
    hasActiveButton: boolean;
  }>;
  internationalData?: {
    country: string;
    undergraduateInfo?: string;
    postgraduateInfo?: string;
    englishRequirements?: string;
    visaGuidelinesPresent?: boolean;
  };
  courseData?: {
    courseName?: string;
    degreeLevel?: string;
    ucasCode?: string;
    entryGrades?: string;
    foundAccordions?: string[];
  };
  formAudit?: FormAuditResult;
  pdfAudit?: PdfAuditResult[];
  discoveredLinksSample?: Array<{ text: string; href: string }>;
}

export type JourneyCohort = 'undergraduate_home' | 'postgraduate_international';

export interface JourneyEvaluation {
  clicks: number;
  timeSeconds: number;
  easeScore: number; // Scale 1 to 10
  scrollDepth: string; // e.g., 'Above the fold', '1-2 screens', 'Deep scroll required'
  ctaClarity: {
    rating: 'EXCELLENT' | 'GOOD' | 'FAIR' | 'POOR';
    assessment: string;
  };
  terminology: {
    rating: 'CLEAR' | 'MODERATE_JARGON' | 'HIGH_JARGON';
    jargonIssues: string[];
    assessment: string;
  };
  breadcrumbs: {
    present: boolean;
    effective: boolean;
    notes: string;
  };
  relatedLinks: {
    effective: boolean;
    notes: string;
    sampleFound: string[];
  };
  missingInformation: string[];
  frictionPoints: string[];
  recommendations: string[];
}

export interface PrebuiltJourneyDefinition {
  id: string;
  number: number;
  cohort: JourneyCohort;
  title: string;
  persona: string;
  prompt: string;
  goal: string;
  startUrl: string;
  targetKeywords: string[];
  category: string;
}

export interface JourneyPathNode {
  stepIndex: number;
  url: string;
  pageTitle: string;
  action: string;
  statusCode: number;
  type: 'origin' | 'redirect' | 'navigation' | 'destination' | 'error';
  elementText?: string;
  notes?: string;
}

export interface JourneyRunRecord {
  id: string;
  name: string;
  persona: string;
  targetUrl: string;
  goal: string;
  prompt?: string;
  cohort?: JourneyCohort;
  journeyNumber?: number;
  status: JourneyStatus;
  startTime: string;
  endTime?: string;
  durationSeconds?: number;
  steps: TelemetryStep[];
  pathTaken?: JourneyPathNode[];
  error?: string;
  extractedDetails?: ExtractedPageData;
  findings: ContensisFinding[];
  evaluation?: JourneyEvaluation;
  summaryNote?: string;
}
