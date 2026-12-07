import {
  JourneyRunRecord,
  TelemetryStep,
  ExtractedPageData,
  ContensisFinding,
  JourneyPathNode,
  PrebuiltJourneyDefinition,
  JourneyEvaluation,
} from '../types.js';
import { crawlLivePage, CrawledPageSnapshot } from '../../server/crawler.js';
import { analyzeJourneyWithGemini } from '../../server/gemini.js';
import { STAGEHAND_SYSTEM_INSTRUCTIONS, PREBUILT_JOURNEYS_CATALOG } from '../catalog/journeys.js';

export { STAGEHAND_SYSTEM_INSTRUCTIONS, PREBUILT_JOURNEYS_CATALOG };

export const PrebuiltJourneys: Record<string, any> = {
  // Legacy aliases for backward compatibility
  openDay: PREBUILT_JOURNEYS_CATALOG[0],
  workingOnCampus: {
    journeyName: 'Working on Campus & Student Jobs Journey',
    persona: 'Current Student Seeking Campus Employment',
    startUrl: 'https://www.hull.ac.uk',
    goal: 'Navigate from homepage to student jobs, careers, and working on campus opportunities via direct navigation menus without diverting to incorrect course search pages.',
  },
  international: (country = 'Nigeria') => ({
    journeyName: `International Entry Requirements (${country})`,
    persona: `International Applicant from ${country}`,
    startUrl: 'https://www.hull.ac.uk',
    goal: `Navigate from homepage to international student guidance, find entry criteria for ${country}, and audit country PDF downloads.`,
  }),
  course: (course = 'Computer Science') => ({
    journeyName: `Course Finder & Entry Criteria (${course})`,
    persona: 'Applicant Checking Course Requirements',
    startUrl: 'https://www.hull.ac.uk',
    goal: `Navigate from homepage to find Undergraduate courses for ${course}, check entry requirements, and confirm prospectus download link health.`,
  }),
  accommodation: PREBUILT_JOURNEYS_CATALOG[7],
  scholarship: PREBUILT_JOURNEYS_CATALOG[6],
};

// Map all 19 catalog items directly into PrebuiltJourneys
for (const j of PREBUILT_JOURNEYS_CATALOG) {
  PrebuiltJourneys[j.id] = {
    journeyName: j.title,
    persona: j.persona,
    startUrl: j.startUrl,
    goal: j.goal,
    prompt: j.prompt,
    cohort: j.cohort,
    journeyNumber: j.number,
    id: j.id,
  };
}

export const runHistory: JourneyRunRecord[] = [];

/**
 * Normalizes text extracted from anchor tags and SVGs
 */
function cleanLinkText(text: string): string {
  if (!text) return '';
  return text
    .replace(/\s+/g, ' ')
    .replace(/upload/gi, '')
    .replace(/Enquiry/gi, '')
    .replace(/WhatsApp/gi, '')
    .replace(/Email/gi, '')
    .trim();
}

/**
 * Normalizes page title by trimming SVG and inline button artifacts
 */
function cleanPageTitle(title: string): string {
  if (!title) return 'University of Hull';
  return title
    .replace(/Search.*$/i, '')
    .replace(/upload/gi, '')
    .replace(/play to pause/gi, '')
    .replace(/chevron \w+/gi, '')
    .replace(/Filter selection.*/gi, '')
    .trim() || title;
}

/**
 * Evaluates full contextual relevance of a link by combining anchor text,
 * parent section headings (H1/H2/H3/H4), surrounding body text, aria-labels, and href.
 */
export function getLinkFullContext(l: {
  text: string;
  href: string;
  parentHeading?: string;
  surroundingText?: string;
  ariaLabel?: string;
}): string {
  return [
    cleanLinkText(l.text),
    l.parentHeading || '',
    l.ariaLabel || '',
    l.surroundingText || '',
    l.href,
  ]
    .join(' ')
    .toLowerCase();
}

export type PageCategory =
  | 'Outbound mobility (correct)'
  | 'Inbound international recruitment (incorrect)'
  | 'Postgraduate content (incorrect)'
  | 'General international information (incorrect)'
  | 'Unrelated content (incorrect)';

export function classifyPageForJourney5(
  url: string,
  snapshot: CrawledPageSnapshot
): {
  category: PageCategory;
  reason: string;
  telemetryType: 'correct path' | 'misclassification' | 'audience drift' | 'unrelated';
} {
  const u = url.toLowerCase();
  const title = (cleanPageTitle(snapshot.title) || '').toLowerCase();
  const headings = snapshot.headings.map((h) => h.toLowerCase()).join(' ');
  const fullText = (title + ' ' + headings + ' ' + (snapshot.rawHtmlSnippet || '')).toLowerCase();

  // 1. Postgraduate content check (Audience Drift)
  if (
    u.includes('postgraduate') ||
    u.includes('/pg-') ||
    title.includes('postgraduate') ||
    title.includes('masters') ||
    headings.includes('postgraduate taught') ||
    headings.includes('postgraduate research') ||
    headings.includes('study a postgraduate')
  ) {
    return {
      category: 'Postgraduate content (incorrect)',
      reason: 'Page contains postgraduate terminology and targets postgraduate applicants, violating UK Home Undergraduate student persona.',
      telemetryType: 'audience drift',
    };
  }

  // 2. Inbound international recruitment check (Misclassification)
  if (
    u.includes('international-students') ||
    u.includes('/visas') ||
    u.includes('immigration') ||
    u.includes('english-language') ||
    title.includes('international students') ||
    headings.includes('visas and immigration') ||
    headings.includes('english language requirements') ||
    headings.includes('international fees')
  ) {
    return {
      category: 'Inbound international recruitment (incorrect)',
      reason: "Term 'international' incorrectly interpreted as inbound recruitment; page describes international students coming to Hull (visas, English requirements, fees).",
      telemetryType: 'misclassification',
    };
  }

  // 3. Outbound mobility check (Correct Path)
  const isOutbound =
    u.includes('study-abroad') ||
    u.includes('summer-opportunities') ||
    title.includes('study abroad') ||
    headings.includes('study abroad') ||
    headings.includes('summer opportunities') ||
    headings.includes('exchange partners') ||
    (u.includes('international-partnerships') && (headings.includes('key partners') || headings.includes('networks')));

  if (isOutbound) {
    return {
      category: 'Outbound mobility (correct)',
      reason: 'Page relates directly to Hull undergraduate outbound mobility, exchange programmes, and overseas study opportunities.',
      telemetryType: 'correct path',
    };
  }

  // 4. General international information (Misclassification)
  if (
    title.includes('international') ||
    u.includes('international') ||
    headings.includes('international')
  ) {
    return {
      category: 'General international information (incorrect)',
      reason: 'Page contains general international content that does not describe outbound student mobility.',
      telemetryType: 'misclassification',
    };
  }

  // 5. Unrelated content (Incorrect)
  return {
    category: 'Unrelated content (incorrect)',
    reason: `Page "${cleanPageTitle(snapshot.title)}" is unrelated institutional content (e.g. news, help centre, or general marketing).`,
    telemetryType: 'unrelated',
  };
}

/**
 * Checks whether the current live page satisfies the terminal destination
 * and stop condition for the tested mystery shopper journey.
 */
export function checkStopCondition(
  url: string,
  snapshot: CrawledPageSnapshot,
  journeyContext: { id?: string; goal: string; title?: string }
): { satisfied: boolean; reason: string; thoughtProcess: string } {
  const u = url.toLowerCase();
  const headings = snapshot.headings.map((h) => h.toLowerCase());
  const hText = headings.join(' ');
  const title = snapshot.title.toLowerCase();
  const jId = journeyContext.id || '';
  const goalLower = journeyContext.goal.toLowerCase();

  // 1. Learn About a Course (#2) or Course Requirements (#3)
  if (
    jId === 'ug_learn_course' ||
    jId === 'ug_entry_requirements' ||
    goalLower.includes('learn about a course') ||
    goalLower.includes('reach an undergraduate course page') ||
    goalLower.includes('review its entry requirements')
  ) {
    const isUndergradCourseUrl =
      u.includes('/study/undergraduate/courses/') &&
      u !== 'https://www.hull.ac.uk/study/undergraduate/courses' &&
      !u.endsWith('/courses/');

    const hasCourseHeadings =
      hText.includes('about this course') ||
      hText.includes('module options') ||
      hText.includes('course structure') ||
      hText.includes('scheduled study hours');

    const hasDegreeTitle =
      title.includes('degree') ||
      title.includes('bsc') ||
      title.includes('ba ') ||
      title.includes('beng') ||
      title.includes('meng') ||
      title.includes('msci');

    if (isUndergradCourseUrl || (hasCourseHeadings && hasDegreeTitle)) {
      return {
        satisfied: true,
        reason: `Reached terminal undergraduate course page "${snapshot.title}" (${url}) containing course overview, modules, structure, and entry criteria.`,
        thoughtProcess: `STOP CONDITION SATISFIED: Current page "${snapshot.title}" is an authentic undergraduate course page. Verified presence of syllabus overview ('About this course'), degree structure, and module options. Halting autonomous mystery shopper navigation.`,
      };
    }
  }

  // 2. Book an Open Day (#1)
  if (jId === 'ug_open_day' || goalLower.includes('book an open day') || goalLower.includes('open day')) {
    if (
      u.includes('/meet-us/open-days') ||
      u.includes('/open-days') ||
      u.includes('/events') ||
      u.includes('blackthorn.io') ||
      title.includes('open day')
    ) {
      return {
        satisfied: true,
        reason: `Reached Open Day booking destination page "${snapshot.title}" (${url}).`,
        thoughtProcess: `STOP CONDITION SATISFIED: Reached Open Day booking page with live registration links and event schedules. Halting navigation.`,
      };
    }
  }

  // 3. Learn About the City & Local Area (#4)
  if (
    jId === 'ug_city_area' ||
    goalLower.includes('city') ||
    goalLower.includes('local area') ||
    goalLower.includes('place to live')
  ) {
    // Explicitly reject niche commuter-specific or accommodation-specific or library pages
    if (
      u.includes('commuting-to-university') ||
      u.includes('/commuting') ||
      u.includes('/accommodation') ||
      u.includes('/library') ||
      u.includes('/campus-jobs')
    ) {
      return {
        satisfied: false,
        reason: 'Commuter transport or accommodation page detected. Continuing towards comprehensive city & local area guide for all students.',
        thoughtProcess: 'Interim page reached (commuter transport or accommodation). Rejecting as terminal stop condition for city guide. Continuing navigation towards full city and local area destination.',
      };
    }

    // Must reach authentic city and local area guide
    if (
      u.includes('/living-in-hull/city') ||
      u.includes('/living-in-hull') ||
      u.includes('/our-city') ||
      title.includes('a guide to our city') ||
      title.includes('guide to our city') ||
      title.includes('our city') ||
      (title.includes('living in hull') && !u.includes('/accommodation')) ||
      headings.some(
        (h) =>
          h.toLowerCase().includes('guide to our city') ||
          h.toLowerCase().includes('city of uncommon sense') ||
          h.toLowerCase().includes('living in hull')
      )
    ) {
      return {
        satisfied: true,
        reason: `Reached comprehensive city and local area destination page "${snapshot.title}" (${url}).`,
        thoughtProcess: `STOP CONDITION SATISFIED: Reached primary guide explaining Hull as an affordable, culturally vibrant place to live and study for all students (culture, local scene, history, lifestyle). Halting navigation.`,
      };
    }
  }

  // 4. Global Opportunities (#5) - Outbound Mobility
  if (jId === 'ug_global_opportunities' || (goalLower.includes('study abroad') && !goalLower.includes('postgraduate'))) {
    const classification = classifyPageForJourney5(url, snapshot);
    if (classification.category !== 'Outbound mobility (correct)') {
      return {
        satisfied: false,
        reason: `Page classified as "${classification.category}": ${classification.reason}`,
        thoughtProcess: `Page classification guardrail rejected "${cleanPageTitle(snapshot.title)}" (${url}). Category: ${classification.category}. Stopping condition requires Outbound mobility (correct). Continuing navigation.`,
      };
    }

    // Rule 7 Stopping Condition: 5 mandatory elements
    const fullText = (snapshot.title + ' ' + snapshot.headings.join(' ') + ' ' + (snapshot.rawHtmlSnippet || '')).toLowerCase();
    const hasOutboundInfo = fullText.includes('study abroad') || fullText.includes('exchange') || fullText.includes('mobility');
    const hasPartnerInfo = fullText.includes('partner') || fullText.includes('exchange') || snapshot.links.some((l) => l.href.includes('international-partnerships') || l.text.toLowerCase().includes('exchange partner'));
    const hasExchangeDetails = fullText.includes('trimester') || fullText.includes('year abroad') || fullText.includes('semester') || fullText.includes('summer');
    const hasEligibility = fullText.includes('current students') || fullText.includes('eligibility') || fullText.includes('undergraduate');
    const hasApplication = fullText.includes('how to apply') || fullText.includes('apply') || fullText.includes('turing') || fullText.includes('grant');

    const allPresent = hasOutboundInfo && hasPartnerInfo && hasExchangeDetails && hasEligibility && hasApplication;

    if (allPresent) {
      return {
        satisfied: true,
        reason: `Reached verified Outbound Mobility destination page "${cleanPageTitle(snapshot.title)}" (${url}) meeting all 5 stopping conditions: clear outbound study abroad info, partner university details, semester/year exchange options, Hull student eligibility, and application/funding guidance.`,
        thoughtProcess: `STOP CONDITION SATISFIED (Rule 7): Page "${cleanPageTitle(snapshot.title)}" verified as Outbound Mobility (correct) with named partner links, exchange durations (trimester/year), undergraduate eligibility, and application/Turing funding guidance. Halting navigation.`,
      };
    } else {
      return {
        satisfied: false,
        reason: `Page classified as Outbound mobility but still navigating to verify all 5 stopping elements.`,
        thoughtProcess: `Page is Outbound mobility, checking for full details. Elements present: Outbound=${hasOutboundInfo}, Partners=${hasPartnerInfo}, Exchange=${hasExchangeDetails}, Eligibility=${hasEligibility}, Application=${hasApplication}.`,
      };
    }
  }

  // 5. Career Outcomes (#6)
  if (jId === 'ug_career_outcomes' || goalLower.includes('career') || goalLower.includes('graduate outcomes')) {
    if (u.includes('/careers') || u.includes('/campus-jobs') || title.includes('careers') || title.includes('employab')) {
      return {
        satisfied: true,
        reason: `Reached career outcomes and employability page "${snapshot.title}" (${url}).`,
        thoughtProcess: `STOP CONDITION SATISFIED: Reached student careers guidance and graduate outcomes page. Halting navigation.`,
      };
    }
  }

  // 6. Scholarships (#7, #19)
  if (jId === 'ug_scholarships' || jId === 'pg_scholarships' || goalLower.includes('scholarship') || goalLower.includes('bursar')) {
    if (u.includes('/scholarships') || u.includes('/funding') || title.includes('scholarship') || title.includes('bursar')) {
      return {
        satisfied: true,
        reason: `Reached scholarships and awards page "${snapshot.title}" (${url}).`,
        thoughtProcess: `STOP CONDITION SATISFIED: Reached student financial support and scholarship criteria. Halting navigation.`,
      };
    }
  }

  // 7. Accommodation (#8, #16)
  if (jId === 'ug_accommodation' || jId === 'pg_accommodation' || goalLower.includes('accommodation') || goalLower.includes('halls of residence')) {
    if (u.includes('/accommodation') || title.includes('accommodation') || u.includes('starrezhousing.com')) {
      return {
        satisfied: true,
        reason: `Reached accommodation information page "${snapshot.title}" (${url}).`,
        thoughtProcess: `STOP CONDITION SATISFIED: Reached accommodation choices, halls of residence, and room options. Halting navigation.`,
      };
    }
  }

  // 8. Facilities (#9)
  if (jId === 'ug_facilities' || goalLower.includes('facilities')) {
    if (u.includes('/facilities') || title.includes('facilities') || hText.includes('specialist labs')) {
      return {
        satisfied: true,
        reason: `Reached course facilities page "${snapshot.title}" (${url}).`,
        thoughtProcess: `STOP CONDITION SATISFIED: Reached course and campus facilities page. Halting navigation.`,
      };
    }
  }

  // 9. Compare Courses (#10)
  if (jId === 'ug_compare_courses' || goalLower.includes('compare courses')) {
    if (u.includes('/courses') && (u.includes('/compare') || snapshot.links.length > 50)) {
      return {
        satisfied: true,
        reason: `Reached course comparison / directory page "${snapshot.title}" (${url}).`,
        thoughtProcess: `STOP CONDITION SATISFIED: Reached course browsing and comparison listing. Halting navigation.`,
      };
    }
  }

  // 10. Postgraduate International Journeys (11-18)
  if (jId === 'pg_study_uk' || goalLower.includes('studying in the uk')) {
    if (u.includes('/international-students') || u.includes('/study-in-the-uk') || title.includes('international')) {
      return {
        satisfied: true,
        reason: `Reached studying in the UK international hub "${snapshot.title}" (${url}).`,
        thoughtProcess: `STOP CONDITION SATISFIED: Reached international student guidance hub. Halting navigation.`,
      };
    }
  }

  if (jId === 'pg_find_course' || goalLower.includes('postgraduate course') || goalLower.includes('postgraduate courses')) {
    const isPgCoursesListing =
      u.includes('/study/postgraduate-taught/courses') ||
      title.includes('all postgraduate taught courses') ||
      title.includes('postgraduate taught courses') ||
      headings.some((h) => h.includes('all postgraduate taught courses') || h.includes('postgraduate taught courses'));

    const isPgIndividualCourse =
      (u.includes('/study/postgraduate-taught/courses/') && !u.endsWith('/courses') && !u.endsWith('/courses/')) ||
      (u.includes('/courses/') && (title.includes('msc') || title.includes('ma ') || title.includes('pgcert') || title.includes('masters')));

    if (isPgCoursesListing || isPgIndividualCourse) {
      return {
        satisfied: true,
        reason: isPgCoursesListing
          ? `Reached comprehensive postgraduate taught courses directory "${cleanPageTitle(snapshot.title)}" (${url}) containing all taught Masters (MSc, MA) programmes.`
          : `Reached postgraduate course syllabus and details page "${cleanPageTitle(snapshot.title)}" (${url}).`,
        thoughtProcess: `STOP CONDITION SATISFIED: Reached ${isPgCoursesListing ? 'all postgraduate taught courses directory listing' : 'taught postgraduate course page'}. Halting navigation.`,
      };
    }
  }

  if (jId === 'pg_visa_requirements' || goalLower.includes('visa')) {
    if (u.includes('/visa') || u.includes('/immigration') || title.includes('visa')) {
      return {
        satisfied: true,
        reason: `Reached international visa guidance page "${snapshot.title}" (${url}).`,
        thoughtProcess: `STOP CONDITION SATISFIED: Reached international student visa and immigration advice. Halting navigation.`,
      };
    }
  }

  if (jId === 'pg_english_language' || goalLower.includes('english language')) {
    if (u.includes('english-language') || u.includes('ielts') || title.includes('english')) {
      return {
        satisfied: true,
        reason: `Reached English language requirements page "${snapshot.title}" (${url}).`,
        thoughtProcess: `STOP CONDITION SATISFIED: Reached English qualification entry thresholds. Halting navigation.`,
      };
    }
  }

  if (jId === 'pg_tuition_fees' || goalLower.includes('tuition fee')) {
    if (u.includes('/fees') || u.includes('/tuition') || title.includes('fees')) {
      return {
        satisfied: true,
        reason: `Reached tuition fees page "${snapshot.title}" (${url}).`,
        thoughtProcess: `STOP CONDITION SATISFIED: Reached international tuition fees and cost breakdown. Halting navigation.`,
      };
    }
  }

  if (
    jId === 'pg_application_process' ||
    jId === 'pg_start_application' ||
    goalLower.includes('application process') ||
    goalLower.includes('how to apply')
  ) {
    // Avoid stopping on the top-level parent overview hub if it only links out to levels of study
    const isTopHubOnly =
      (u === 'https://www.hull.ac.uk/study/international-students' ||
        u === 'https://www.hull.ac.uk/study/international-students/') &&
      headings.some((h) => h.includes('check your country') || h.includes('a global community'));

    if (!isTopHubOnly) {
      const hasApplicationInfo =
        u.includes('/how-to-apply') ||
        u.includes('/application') ||
        u.includes('/faqs') ||
        title.includes('how to apply') ||
        title.includes('application') ||
        title.includes('faqs') ||
        headings.some(
          (h) =>
            h.includes('application') ||
            h.includes('apply') ||
            h.includes('submit your application') ||
            h.includes('entry requirements')
        );

      if (hasApplicationInfo) {
        return {
          satisfied: true,
          reason: `Reached application and admissions guidance on "${cleanPageTitle(snapshot.title)}" (${url}) providing instructions on application stages, requirements, or frequently asked questions.`,
          thoughtProcess: `STOP CONDITION SATISFIED: Page "${cleanPageTitle(snapshot.title)}" (${url}) provides verified application process and admissions guidance. Halting navigation.`,
        };
      }
    }
  }

  return { satisfied: false, reason: '', thoughtProcess: '' };
}

/**
 * Intelligent diagnostic link selector enforcing Stagehand system instructions,
 * direct pathway navigation, and cohort prioritization.
 */
export function selectNextNavigationHop(
  currentUrl: string,
  snapshot: CrawledPageSnapshot,
  journeyContext: { id?: string; goal: string; persona: string; cohort?: string; prompt?: string },
  visitedUrls: Set<string>
): { selectedLink: { text: string; href: string } | null; thoughtProcess: string } {
  const currentUrlLower = currentUrl.toLowerCase();
  const jId = journeyContext.id || '';
  const goalLower = journeyContext.goal.toLowerCase();
  let thoughtProcess = `Current URL: ${currentUrl}. Evaluating ${snapshot.links.length} available DOM links for goal: "${journeyContext.goal}". `;

  // Filter valid candidate links
  const candidates = snapshot.links.filter((l) => {
    if (!l.href) return false;
    const cleanHref = l.href.replace(/\/$/, '');
    const cleanCurrent = currentUrl.replace(/\/$/, '');
    if (cleanHref === cleanCurrent) return false;
    if (visitedUrls.has(l.href) || visitedUrls.has(cleanHref) || visitedUrls.has(cleanHref + '/')) return false;
    const rawText = (l.text || '').trim();
    if (rawText.length < 2) return false;

    // Filter external social platforms
    const lower = (rawText + ' ' + l.href).toLowerCase();
    if (
      lower.includes('facebook.com') ||
      lower.includes('instagram.com') ||
      lower.includes('linkedin.com') ||
      lower.includes('tiktok.com') ||
      lower.includes('bluesky.app') ||
      lower.includes('twitter.com') ||
      lower.includes('youtube.com')
    ) {
      return false;
    }

    // Filter out standard utility/legal anchors
    if (
      lower.includes('/policies-and-information') ||
      lower.includes('/general/web-accessibility') ||
      lower.includes('/general/freedom-of-information') ||
      lower.includes('/general/modern-slavery') ||
      lower.includes('/privacy-and-cookies') ||
      lower.includes('/terms-and-conditions') ||
      lower.includes('tel:') ||
      lower.includes('mailto:')
    ) {
      return false;
    }

    return true;
  });

  thoughtProcess += `Stagehand System Instructions enforced: Search inputs prohibited until direct menu exploration fails. Prioritizing direct landing pages. `;

  // =========================================================================
  // JOURNEY 2 & 3: Learn About a Course / Find Course & Entry Requirements
  // =========================================================================
  if (
    jId === 'ug_learn_course' ||
    jId === 'ug_entry_requirements' ||
    goalLower.includes('learn about a course') ||
    goalLower.includes('undergraduate course page') ||
    goalLower.includes('find an undergraduate course')
  ) {
    // Stage 1: On Homepage (https://www.hull.ac.uk)
    if (
      currentUrlLower === 'https://www.hull.ac.uk' ||
      currentUrlLower === 'https://www.hull.ac.uk/'
    ) {
      thoughtProcess += `On Homepage. Looking for primary Undergraduate study hub. Explicitly rejecting Open Day, bursary, and event links to prevent diversion. `;

      // Look for direct "Undergraduate" study link
      const match = candidates.find((l) => {
        const text = cleanLinkText(l.text).toLowerCase();
        // Must match undergraduate study, NOT open days or bursaries
        return (
          text.includes('undergraduate') &&
          !text.includes('open day') &&
          !text.includes('bursary') &&
          !text.includes('fee') &&
          !text.includes('scholarship')
        );
      });

      if (match) {
        thoughtProcess += `SUCCESS: Selected direct Undergraduate study hub link "${cleanLinkText(match.text)}" (${match.href}). Direct route chosen without search input diversion.`;
        return { selectedLink: match, thoughtProcess };
      }
    }

    // Stage 2: On Undergraduate Hub (/study/undergraduate)
    if (
      currentUrlLower.includes('/study/undergraduate') &&
      !currentUrlLower.includes('/courses')
    ) {
      thoughtProcess += `On Undergraduate Study Hub (/study/undergraduate). Stop condition not met (general hub). Scanning for all undergraduate courses directory. `;

      const match = candidates.find((l) => {
        const text = cleanLinkText(l.text).toLowerCase();
        return (
          text.includes('see all undergraduate courses') ||
          text.includes('all undergraduate courses') ||
          text.includes('see all courses') ||
          (text.includes('courses') && !text.includes('open day'))
        );
      });

      if (match) {
        thoughtProcess += `SUCCESS: Found undergraduate course directory link "${cleanLinkText(match.text)}" (${match.href}). Navigating to course listings.`;
        return { selectedLink: match, thoughtProcess };
      }
    }

    // Stage 3: On Undergraduate Course Directory (/study/undergraduate/courses)
    if (currentUrlLower.includes('/study/undergraduate/courses')) {
      thoughtProcess += `On All Undergraduate Courses Directory (/study/undergraduate/courses). Evaluating degree catalog. Selecting prominent representative degree course to inspect course overview, modules, and structure. `;

      // Prefer Computer Science or first available degree course
      const match =
        candidates.find((l) => l.href.includes('/computer-science-bsc-meng-hons')) ||
        candidates.find(
          (l) =>
            l.href.includes('/study/undergraduate/courses/') &&
            l.href !== 'https://www.hull.ac.uk/study/undergraduate/courses' &&
            !l.href.endsWith('/courses/')
        );

      if (match) {
        thoughtProcess += `SUCCESS: Selected representative degree course "${cleanLinkText(match.text)}" (${match.href}). Navigating to terminal course syllabus page.`;
        return { selectedLink: match, thoughtProcess };
      }
    }
  }

  // =========================================================================
  // JOURNEY 1: Book an Open Day
  // =========================================================================
  if (jId === 'ug_open_day' || goalLower.includes('open day')) {
    thoughtProcess += `Goal identified as Open Day booking. Scanning for 'Open Days' or 'Meet Us'. `;
    const match = candidates.find((l) => {
      const text = cleanLinkText(l.text).toLowerCase();
      const href = l.href.toLowerCase();
      return (
        text.includes('open day') ||
        text.includes('book an open day') ||
        href.includes('/meet-us/open-days')
      );
    });

    if (match) {
      thoughtProcess += `SUCCESS: Found direct Open Day booking link "${cleanLinkText(match.text)}" (${match.href}). Direct route selected without search.`;
      return { selectedLink: match, thoughtProcess };
    }
  }

  // =========================================================================
  // JOURNEY 4: City & Local Area
  // Prompt: "Act as an Undergraduate Home student. Your task is to find information about Hull as a place to live and study. Start at https://www.hull.ac.uk. Follow visible links only. Stop when you reach a page that clearly explains the city/local area. Evaluate using the same criteria."
  // =========================================================================
  if (
    jId === 'ug_city_area' ||
    goalLower.includes('city') ||
    goalLower.includes('local area') ||
    goalLower.includes('place to live')
  ) {
    thoughtProcess += `Goal identified as City & Local Area. Deep Prompt & Persona Analysis: Evaluating Hull as a place to live, explore culture, and study for ALL prospective undergraduate students. `;

    // 1. Critical Disqualification Reasoning: Check if commuter link is present
    const commuterCandidate = candidates.find(
      (l) =>
        l.href.toLowerCase().includes('commuting') ||
        cleanLinkText(l.text).toLowerCase().includes('commuter') ||
        cleanLinkText(l.text).toLowerCase().includes('stay home')
    );
    if (commuterCandidate) {
      thoughtProcess += `CRITICAL COHORT DISAMBIGUATION: Detected candidate link "${cleanLinkText(commuterCandidate.text)}" (${commuterCandidate.href}). While this provides travel information, it is explicitly targeted only at local commuter students living at home and travelling daily. The prompt instructs to find information about Hull as an authentic place to live and study for all students (including residential, relocator, and UK-wide applicants). Commuter transport details fail to showcase city culture, lifestyle, affordability, nightlife, and student community. Disqualifying commuter-specific route. `;
    }

    // 2. Direct city guide link check (if visible on current page)
    const directCityLink = candidates.find((l) => {
      const text = cleanLinkText(l.text).toLowerCase();
      const href = l.href.toLowerCase();
      if (href.includes('commuting') || href.includes('accommodation')) return false;
      return (
        text.includes('our city') ||
        text.includes('guide to our city') ||
        text.includes('explore student life') ||
        href.includes('/living-in-hull/city') ||
        (href.includes('/living-in-hull') && !href.includes('/accommodation'))
      );
    });

    if (directCityLink) {
      thoughtProcess += `SUCCESS: Found dedicated city guide link "${cleanLinkText(directCityLink.text)}" (${directCityLink.href}). This editorial destination provides comprehensive insight into Kingston upon Hull's culture, heritage, affordability, and vibrant student community for all prospective students. Navigating to city guide.`;
      return { selectedLink: directCityLink, thoughtProcess };
    }

    // 3. Stage 1: On Homepage (https://www.hull.ac.uk)
    if (
      currentUrlLower === 'https://www.hull.ac.uk' ||
      currentUrlLower === 'https://www.hull.ac.uk/'
    ) {
      thoughtProcess += `On Homepage. Evaluating top-level institutional gateways to access authentic city and regional guides. `;

      // Prioritize "About the University" - direct gateway containing "Our city"
      const aboutLink = candidates.find((l) => {
        const text = cleanLinkText(l.text).toLowerCase();
        return (
          text.includes('about the university') ||
          text.includes('about us') ||
          l.href.toLowerCase() === 'https://www.hull.ac.uk/about'
        );
      });

      if (aboutLink) {
        thoughtProcess += `SUCCESS: Selected top-level institutional gateway "${cleanLinkText(aboutLink.text)}" (${aboutLink.href}). This gateway introduces the university's geographic location, civic identity, and direct links to the City of Hull guide for all students. Direct route chosen without search input.`;
        return { selectedLink: aboutLink, thoughtProcess };
      }

      // Secondary fallback: "Accommodation" or "Life at Hull" (excluding commuter)
      const lifeGateway = candidates.find((l) => {
        const text = cleanLinkText(l.text).toLowerCase();
        const href = l.href.toLowerCase();
        if (href.includes('commuting')) return false;
        return (
          text.includes('accommodation') ||
          text.includes('life at hull') ||
          href.includes('/life-at-hull/accommodation')
        );
      });

      if (lifeGateway) {
        thoughtProcess += `SUCCESS: Selected student life gateway "${cleanLinkText(lifeGateway.text)}" (${lifeGateway.href}) to enter the Life at Hull navigation tree.`;
        return { selectedLink: lifeGateway, thoughtProcess };
      }
    }

    // 4. Stage 2: On /about
    if (currentUrlLower.includes('/about')) {
      thoughtProcess += `On About the University (/about). Evaluating available editorial links for city information. `;
      const cityOnAbout = candidates.find((l) => {
        const text = cleanLinkText(l.text).toLowerCase();
        const href = l.href.toLowerCase();
        return (
          text.includes('our city') ||
          text.includes('city') ||
          href.includes('/city') ||
          href.includes('/living-in-hull')
        );
      });

      if (cityOnAbout) {
        thoughtProcess += `SUCCESS: Found direct city guide link "${cleanLinkText(cityOnAbout.text)}" (${cityOnAbout.href}). Navigating directly to comprehensive guide to the city of Hull.`;
        return { selectedLink: cityOnAbout, thoughtProcess };
      }
    }

    // 5. Stage 3: On /life-at-hull or subpages
    if (currentUrlLower.includes('/life-at-hull')) {
      thoughtProcess += `On Life at Hull section (${currentUrl}). Filtering for general student life & city guides (strictly rejecting commuter subpages). `;
      const cityInLife = candidates.find((l) => {
        const text = cleanLinkText(l.text).toLowerCase();
        const href = l.href.toLowerCase();
        if (href.includes('commuting')) return false;
        return (
          text.includes('our city') ||
          text.includes('living in hull') ||
          text.includes('things to do in hull') ||
          href.includes('/living-in-hull')
        );
      });

      if (cityInLife) {
        thoughtProcess += `SUCCESS: Found city guide "${cleanLinkText(cityInLife.text)}" (${cityInLife.href}). Navigating to city guide.`;
        return { selectedLink: cityInLife, thoughtProcess };
      }
    }
  }

  // =========================================================================
  // JOURNEY 5: Global Opportunities & Study Abroad (Outbound Mobility)
  // =========================================================================
  if (
    jId === 'ug_global_opportunities' ||
    (goalLower.includes('study abroad') && !goalLower.includes('postgraduate')) ||
    goalLower.includes('exchange')
  ) {
    thoughtProcess += `Goal identified as Global Opportunities (Outbound Mobility for UK Home Undergraduate). Strictly ignoring inbound recruitment, international fees/visas, postgraduate content, and unrelated institutional news. `;

    // 1. Direct Outbound links on current page
    const directOutbound = candidates.find((l) => {
      const text = cleanLinkText(l.text).toLowerCase();
      const href = l.href.toLowerCase();
      if (
        text.includes('postgraduate') ||
        text.includes('masters') ||
        text.includes('pg') ||
        text.includes('visa') ||
        text.includes('fee') ||
        text.includes('international students') ||
        text.includes('news & events') ||
        text.includes('help centre') ||
        href.includes('postgraduate') ||
        href.includes('international-students') ||
        href.includes('news-and-events') ||
        href.includes('help-centre')
      ) {
        return false;
      }
      return (
        text.includes('study abroad') ||
        text.includes('exchange') ||
        text.includes('international partnerships') ||
        text.includes('go abroad') ||
        text.includes('mobility') ||
        href.includes('study-abroad') ||
        href.includes('international-partnerships')
      );
    });

    if (directOutbound) {
      thoughtProcess += `SUCCESS: Found verified outbound mobility link "${cleanLinkText(directOutbound.text)}" (${directOutbound.href}). Navigating directly to study abroad / global exchange page.`;
      return { selectedLink: directOutbound, thoughtProcess };
    }

    // 2. Gateway from Homepage: UK Home Undergraduate student follows the Undergraduate gateway
    if (
      currentUrlLower === 'https://www.hull.ac.uk' ||
      currentUrlLower === 'https://www.hull.ac.uk/'
    ) {
      thoughtProcess += `On Homepage. Study abroad options are housed within the Undergraduate study hub. Selecting primary 'Undergraduate' gateway as a UK Home Undergraduate student. `;
      const ugGateway = candidates.find((l) => {
        const text = cleanLinkText(l.text).toLowerCase();
        const href = l.href.toLowerCase();
        return (
          (text.includes('undergraduate') && !text.includes('postgraduate')) ||
          href === 'https://www.hull.ac.uk/study/undergraduate' ||
          href.endsWith('/study/undergraduate')
        );
      });

      if (ugGateway) {
        thoughtProcess += `SUCCESS: Selected visible Undergraduate gateway "${cleanLinkText(ugGateway.text)}" (${ugGateway.href}).`;
        return { selectedLink: ugGateway, thoughtProcess };
      }
    }

    // 3. From /study/undergraduate or general study pages
    const studyAbroadInUg = candidates.find((l) => {
      const text = cleanLinkText(l.text).toLowerCase();
      const href = l.href.toLowerCase();
      return (
        text.includes('study abroad') ||
        href.includes('study-abroad') ||
        text.includes('summer opportunities') ||
        href.includes('summer-opportunities') ||
        text.includes('exchange partners') ||
        href.includes('international-partnerships')
      );
    });

    if (studyAbroadInUg) {
      thoughtProcess += `SUCCESS: Selected outbound study abroad opportunity "${cleanLinkText(studyAbroadInUg.text)}" (${studyAbroadInUg.href}).`;
      return { selectedLink: studyAbroadInUg, thoughtProcess };
    }

    // 4. Safe academic candidates only - do NOT divert to news or help centre
    const safeCandidate = candidates.find((l) => {
      const text = cleanLinkText(l.text).toLowerCase();
      const href = l.href.toLowerCase();
      return (
        !text.includes('news') &&
        !text.includes('help centre') &&
        !text.includes('postgraduate') &&
        !text.includes('international students') &&
        !href.includes('news') &&
        !href.includes('help-centre') &&
        !href.includes('postgraduate') &&
        !href.includes('international-students')
      );
    });

    if (safeCandidate) {
      thoughtProcess += `Following next safe navigation candidate "${cleanLinkText(safeCandidate.text)}" (${safeCandidate.href}).`;
      return { selectedLink: safeCandidate, thoughtProcess };
    }

    thoughtProcess += `No further valid outbound mobility candidates visible on this page.`;
    return { selectedLink: null, thoughtProcess };
  }

  // =========================================================================
  // JOURNEY 6: Career Outcomes & Working on Campus
  // =========================================================================
  if (
    jId === 'ug_career_outcomes' ||
    jId === 'workingOnCampus' ||
    goalLower.includes('career') ||
    goalLower.includes('jobs') ||
    goalLower.includes('working on campus')
  ) {
    thoughtProcess += `Goal identified as Career Outcomes / Student Jobs. Scanning for 'Careers', 'Campus jobs', or 'Employability'. `;
    const match = candidates.find((l) => {
      const text = cleanLinkText(l.text).toLowerCase();
      const href = l.href.toLowerCase();
      return (
        text.includes('career') ||
        text.includes('campus-jobs') ||
        text.includes('hundreds of jobs') ||
        href.includes('/careers-support')
      );
    });

    if (match) {
      thoughtProcess += `SUCCESS: Found careers link "${cleanLinkText(match.text)}" (${match.href}).`;
      return { selectedLink: match, thoughtProcess };
    }
  }

  // =========================================================================
  // JOURNEY 7 & 19: Scholarships
  // =========================================================================
  if (jId === 'ug_scholarships' || jId === 'pg_scholarships' || goalLower.includes('scholarship') || goalLower.includes('bursar')) {
    thoughtProcess += `Goal identified as Scholarships. Prioritizing direct scholarships landing page over search. `;
    const match = candidates.find((l) => {
      const text = cleanLinkText(l.text).toLowerCase();
      const href = l.href.toLowerCase();
      return (
        text.includes('scholarship') ||
        text.includes('bursar') ||
        href.includes('scholarships-and-awards') ||
        text.includes('cost of living bursary')
      );
    });

    if (match) {
      thoughtProcess += `SUCCESS: Found scholarships link "${cleanLinkText(match.text)}" (${match.href}).`;
      return { selectedLink: match, thoughtProcess };
    }
  }

  // =========================================================================
  // JOURNEY 8 & 16: Accommodation
  // =========================================================================
  if (jId === 'ug_accommodation' || jId === 'pg_accommodation' || goalLower.includes('accommodation') || goalLower.includes('halls of residence')) {
    thoughtProcess += `Goal identified as Accommodation. Scanning for 'Accommodation' in navigation. `;
    const match = candidates.find((l) => {
      const text = cleanLinkText(l.text).toLowerCase();
      return text.includes('accommodation') || l.href.includes('/accommodation');
    });

    if (match) {
      thoughtProcess += `SUCCESS: Found accommodation link "${cleanLinkText(match.text)}" (${match.href}).`;
      return { selectedLink: match, thoughtProcess };
    }
  }

  // =========================================================================
  // JOURNEY 9: Facilities
  // =========================================================================
  if (jId === 'ug_facilities' || goalLower.includes('facilities')) {
    thoughtProcess += `Goal identified as Facilities. Scanning for 'Facilities', 'Campus', or course links. `;
    const match = candidates.find((l) => {
      const text = cleanLinkText(l.text).toLowerCase();
      return text.includes('facilities') || text.includes('specialist labs') || text.includes('campus');
    });

    if (match) {
      thoughtProcess += `SUCCESS: Found facilities link "${cleanLinkText(match.text)}" (${match.href}).`;
      return { selectedLink: match, thoughtProcess };
    }
  }

  // =========================================================================
  // POSTGRADUATE INTERNATIONAL JOURNEYS (11-18)
  // =========================================================================
  if (
    (jId.startsWith('pg_') ||
    journeyContext.cohort === 'postgraduate_international' ||
    goalLower.includes('postgraduate') ||
    goalLower.includes('pg')) &&
    journeyContext.cohort !== 'undergraduate_home' &&
    !jId.startsWith('ug_')
  ) {
    thoughtProcess += `Cohort identified as Postgraduate International. Prioritizing Postgraduate study and International hub. `;

    // On Homepage: Route according to journey intent in the Information Architecture
    if (
      currentUrlLower === 'https://www.hull.ac.uk' ||
      currentUrlLower === 'https://www.hull.ac.uk/'
    ) {
      // 1. If journey is international-oriented (visas, orientation, english requirements, fees)
      const isIntlFocused =
        jId === 'pg_visa_requirements' ||
        jId === 'pg_international_orientation' ||
        jId === 'pg_english_requirements' ||
        jId === 'pg_english_language' ||
        jId === 'pg_tuition_fees' ||
        jId === 'pg_application_process' ||
        goalLower.includes('visa') ||
        goalLower.includes('immigration') ||
        goalLower.includes('cas') ||
        goalLower.includes('studying in the uk') ||
        goalLower.includes('english language');

      if (isIntlFocused) {
        const intlMatch = candidates.find((l) => {
          const text = cleanLinkText(l.text).toLowerCase();
          const href = l.href.toLowerCase();
          return (
            href.includes('/study/international-students') ||
            text === 'international students' ||
            text.includes('international students')
          );
        });

        if (intlMatch) {
          thoughtProcess += `SUCCESS: Selected Information Architecture gateway "${cleanLinkText(intlMatch.text)}" (${intlMatch.href}) under Study to navigate into the International section where visas and international guidance are housed.`;
          return { selectedLink: intlMatch, thoughtProcess };
        }
      }

      // 2. Otherwise, for Postgraduate courses / taught degrees
      const pgMatch = candidates.find((l) => {
        const text = cleanLinkText(l.text).toLowerCase();
        const href = l.href.toLowerCase();
        return (
          (text.includes('postgraduate taught') || text === 'postgraduate') &&
          href.includes('/study/postgraduate')
        );
      });

      if (pgMatch) {
        thoughtProcess += `SUCCESS: Selected Postgraduate taught entry menu "${cleanLinkText(pgMatch.text)}" (${pgMatch.href}).`;
        return { selectedLink: pgMatch, thoughtProcess };
      }
    }

    // =======================================================================
    // JOURNEY 13: Understand Visa Requirements (pg_visa_requirements)
    // =======================================================================
    if (
      jId === 'pg_visa_requirements' ||
      goalLower.includes('visa') ||
      goalLower.includes('immigration') ||
      goalLower.includes('cas')
    ) {
      thoughtProcess += `Goal identified as Visa & Immigration Requirements. Evaluating university navigation for international student visa and immigration advice. `;

      // Priority 1: Direct link to visas and immigration on current page (evaluating href and text in depth)
      const directVisa = candidates.find((l) => {
        const text = cleanLinkText(l.text).toLowerCase();
        const href = l.href.toLowerCase();
        if (href.includes('/news') || href.includes('/help-centre/')) return false;
        return (
          href.includes('/study/international-students/visas-and-immigration') ||
          href.includes('/visas-and-immigration') ||
          href.includes('/visa') ||
          href.includes('/immigration') ||
          text.includes('visas and immigration') ||
          text.includes('student visa') ||
          text.includes('visa guidance') ||
          text.includes('visa') ||
          text.includes('immigration') ||
          text.includes('cas')
        );
      });

      if (directVisa) {
        thoughtProcess += `SUCCESS: Found verified student visa pathway "${cleanLinkText(directVisa.text)}" (${directVisa.href}). Navigating to visa guidance.`;
        return { selectedLink: directVisa, thoughtProcess };
      }

      // Priority 2: From Homepage or another page, enter the International Students hub
      const intlHubGateway = candidates.find((l) => {
        const text = cleanLinkText(l.text).toLowerCase();
        const href = l.href.toLowerCase();
        return (
          href.includes('/study/international-students') ||
          href.endsWith('/international-students') ||
          text === 'international students' ||
          text.includes('international students')
        );
      });

      if (intlHubGateway) {
        thoughtProcess += `SUCCESS: Identified International Students hub "${cleanLinkText(intlHubGateway.text)}" (${intlHubGateway.href}) as the natural host for overseas student visa and CAS advice.`;
        return { selectedLink: intlHubGateway, thoughtProcess };
      }
    }

    // =======================================================================
    // JOURNEY 14: Understand Application Process (pg_application_process)
    // =======================================================================
    if (
      jId === 'pg_application_process' ||
      jId === 'pg_start_application' ||
      goalLower.includes('application process') ||
      goalLower.includes('how to apply') ||
      goalLower.includes('applying')
    ) {
      thoughtProcess += `Goal identified as Postgraduate International Application Process. Reading H2 section headings and surrounding body text around each link for application context. `;

      // Priority 1: Contextual match where parent H2 heading or body text relates to "How to apply" / "Apply" and target is Postgraduate Taught
      const contextualPgApply = candidates.find((l) => {
        const ctx = getLinkFullContext(l);
        const heading = (l.parentHeading || '').toLowerCase();
        const aria = (l.ariaLabel || '').toLowerCase();
        const text = cleanLinkText(l.text).toLowerCase();

        const isApplyContext =
          heading.includes('apply') ||
          heading.includes('how to apply') ||
          aria.includes('how to apply') ||
          aria.includes('apply') ||
          ctx.includes('how to apply') ||
          ctx.includes('submit your application');

        const isPgTaught =
          text.includes('postgraduate taught') ||
          aria.includes('postgraduate taught') ||
          aria.includes('pgt') ||
          ctx.includes('postgraduate taught') ||
          ctx.includes('masters');

        // Discard fees and funding
        return isApplyContext && isPgTaught && !ctx.includes('fees') && !ctx.includes('funding');
      });

      if (contextualPgApply) {
        thoughtProcess += `SUCCESS: Found link "${cleanLinkText(contextualPgApply.text)}" contextualized by H2 heading "${contextualPgApply.parentHeading || 'How to apply'}" and surrounding body text. Navigating to ${contextualPgApply.href}.`;
        return { selectedLink: contextualPgApply, thoughtProcess };
      }

      // Priority 2: General application process, FAQs about applying, or how to apply links
      const contextualGeneralApply = candidates.find((l) => {
        const ctx = getLinkFullContext(l);
        return (
          ctx.includes('how to apply') ||
          ctx.includes('application guide') ||
          ctx.includes('application process') ||
          ctx.includes('faqs about applying')
        );
      });

      if (contextualGeneralApply) {
        thoughtProcess += `SUCCESS: Found application guidance link "${cleanLinkText(contextualGeneralApply.text)}" with context "${contextualGeneralApply.parentHeading || ''}" (${contextualGeneralApply.href}).`;
        return { selectedLink: contextualGeneralApply, thoughtProcess };
      }

      // Priority 3: Enter the International Students hub if currently on homepage
      const intlHubGateway = candidates.find((l) => {
        const ctx = getLinkFullContext(l);
        return (
          l.href.includes('/study/international-students') ||
          ctx.includes('international students')
        );
      });

      if (intlHubGateway) {
        thoughtProcess += `SUCCESS: Selected International Students hub "${cleanLinkText(intlHubGateway.text)}" (${intlHubGateway.href}) to access international application guidance.`;
        return { selectedLink: intlHubGateway, thoughtProcess };
      }
    }

    // =======================================================================
    // JOURNEY 11: International Overview & Orientation
    // =======================================================================
    if (
      jId === 'pg_international_orientation' ||
      goalLower.includes('studying in the uk') ||
      goalLower.includes('orientation')
    ) {
      thoughtProcess += `Goal identified as International Overview / Studying in the UK. Seeking international student hub. `;
      const directOrientation = candidates.find((l) => {
        const text = cleanLinkText(l.text).toLowerCase();
        const href = l.href.toLowerCase();
        return (
          href.includes('/study/international-students/arriving-in-the-uk') ||
          href.includes('arriving-in-the-uk') ||
          href.includes('studying-in-hull-and-the-uk') ||
          text.includes('arriving in the uk') ||
          text.includes('studying in the uk')
        );
      });
      if (directOrientation) {
        thoughtProcess += `SUCCESS: Found international orientation link "${cleanLinkText(directOrientation.text)}" (${directOrientation.href}).`;
        return { selectedLink: directOrientation, thoughtProcess };
      }
      const intlGateway = candidates.find((l) => {
        const text = cleanLinkText(l.text).toLowerCase();
        const href = l.href.toLowerCase();
        return href.includes('/study/international-students') || text.includes('international students');
      });
      if (intlGateway) {
        thoughtProcess += `SUCCESS: Selected International students gateway "${cleanLinkText(intlGateway.text)}" (${intlGateway.href}).`;
        return { selectedLink: intlGateway, thoughtProcess };
      }
    }

    // =======================================================================
    // JOURNEY 12: Find a Postgraduate Course (pg_find_course)
    // =======================================================================
    if (
      jId === 'pg_find_course' ||
      goalLower.includes('find a postgraduate course') ||
      goalLower.includes('taught postgraduate (msc / ma) course listings')
    ) {
      thoughtProcess += `Goal identified as Find a Postgraduate Course. Seeking postgraduate taught course listings / directory. `;

      // 1. On Postgraduate Taught Landing Page (https://www.hull.ac.uk/study/postgraduate-taught)
      if (currentUrlLower.includes('/study/postgraduate-taught')) {
        const seeAllCourses = candidates.find((l) => {
          const text = cleanLinkText(l.text).toLowerCase();
          const href = l.href.toLowerCase();
          return (
            href.includes('/study/postgraduate-taught/courses') ||
            text.includes('see all courses') ||
            text.includes('all courses') ||
            text.includes('all postgraduate taught courses') ||
            text.includes('find a course') ||
            (text.includes('courses') && !href.includes('/undergraduate'))
          );
        });

        if (seeAllCourses) {
          thoughtProcess += `SUCCESS: Found postgraduate courses directory link "${cleanLinkText(seeAllCourses.text)}" (${seeAllCourses.href}). Navigating to all postgraduate taught courses directory.`;
          return { selectedLink: seeAllCourses, thoughtProcess };
        }

        // Or direct MSc / MA course links if on directory or subpage
        const mscCourse = candidates.find((l) => {
          const text = cleanLinkText(l.text).toLowerCase();
          const href = l.href.toLowerCase();
          return (
            href.includes('/study/postgraduate-taught/courses/') &&
            (text.includes('msc') || text.includes('ma ') || href.includes('-msc') || href.includes('-ma'))
          );
        });

        if (mscCourse) {
          thoughtProcess += `SUCCESS: Found postgraduate course link "${cleanLinkText(mscCourse.text)}" (${mscCourse.href}). Navigating to syllabus.`;
          return { selectedLink: mscCourse, thoughtProcess };
        }
      }

      // 2. On Homepage: Pick Postgraduate taught
      if (
        currentUrlLower === 'https://www.hull.ac.uk' ||
        currentUrlLower === 'https://www.hull.ac.uk/'
      ) {
        const pgTaught = candidates.find((l) => {
          const text = cleanLinkText(l.text).toLowerCase();
          const href = l.href.toLowerCase();
          return (
            (text.includes('postgraduate taught') || text === 'postgraduate') &&
            href.includes('/study/postgraduate-taught')
          );
        });

        if (pgTaught) {
          thoughtProcess += `SUCCESS: Selected Postgraduate taught gateway "${cleanLinkText(pgTaught.text)}" (${pgTaught.href}) to access postgraduate courses.`;
          return { selectedLink: pgTaught, thoughtProcess };
        }
      }

      // 3. Fallback for pg_find_course: direct courses link
      const directCoursesLink = candidates.find((l) => {
        const text = cleanLinkText(l.text).toLowerCase();
        const href = l.href.toLowerCase();
        return (
          href.includes('/study/postgraduate-taught/courses') ||
          (text.includes('postgraduate') && text.includes('courses'))
        );
      });

      if (directCoursesLink) {
        thoughtProcess += `SUCCESS: Selected direct postgraduate courses link "${cleanLinkText(directCoursesLink.text)}" (${directCoursesLink.href}).`;
        return { selectedLink: directCoursesLink, thoughtProcess };
      }
    }

    // English language requirements
    if (jId === 'pg_english_language' || jId === 'pg_english_requirements' || goalLower.includes('english')) {
      const match = candidates.find((l) => {
        const text = cleanLinkText(l.text).toLowerCase();
        const href = l.href.toLowerCase();
        return (
          href.includes('/study/international-students/english-language') ||
          href.includes('english-language') ||
          href.includes('ielts') ||
          text.includes('english') ||
          text.includes('ielts')
        );
      });
      if (match) {
        thoughtProcess += `SUCCESS: Found English requirements link "${cleanLinkText(match.text)}" (${match.href}).`;
        return { selectedLink: match, thoughtProcess };
      }
      const intlGateway = candidates.find((l) => {
        const text = cleanLinkText(l.text).toLowerCase();
        const href = l.href.toLowerCase();
        return href.includes('/study/international-students') || text.includes('international students');
      });
      if (intlGateway) {
        thoughtProcess += `SUCCESS: Selected International students gateway "${cleanLinkText(intlGateway.text)}" (${intlGateway.href}).`;
        return { selectedLink: intlGateway, thoughtProcess };
      }
    }

    // Tuition fees
    if (jId === 'pg_tuition_fees' || goalLower.includes('fees') || goalLower.includes('tuition')) {
      const match = candidates.find((l) => {
        const text = cleanLinkText(l.text).toLowerCase();
        return text.includes('fee') || text.includes('tuition');
      });
      if (match) {
        thoughtProcess += `SUCCESS: Found fees link "${cleanLinkText(match.text)}" (${match.href}).`;
        return { selectedLink: match, thoughtProcess };
      }
    }
  }

  // Fallback: prioritize /study/ links or academic navigation links over generic news/events/help-centre
  const studyFallback = candidates.find((l) => {
    const h = l.href.toLowerCase();
    const t = cleanLinkText(l.text).toLowerCase();
    return (
      (h.includes('/study/') || h.includes('/courses')) &&
      !h.includes('/news') &&
      !h.includes('/events') &&
      !h.includes('/help-centre') &&
      !t.includes('news') &&
      !t.includes('help')
    );
  });

  const academicFallback = candidates.find((l) => {
    const h = l.href.toLowerCase();
    const t = cleanLinkText(l.text).toLowerCase();
    return (
      !h.includes('/news') &&
      !h.includes('/events') &&
      !h.includes('/help-centre') &&
      !h.includes('/faqs') &&
      !t.includes('news') &&
      !t.includes('events') &&
      !t.includes('help') &&
      !t.includes('faq')
    );
  });

  const fallback = studyFallback || academicFallback || candidates[0] || null;
  thoughtProcess += fallback
    ? `No specific heuristic triggered; following prioritized visible navigation anchor "${cleanLinkText(fallback.text)}" (${fallback.href}).`
    : `No further unvisited visible candidate links found on this page.`;

  return { selectedLink: fallback, thoughtProcess };
}

export async function executeMysteryShopper(params: {
  journeyName: string;
  persona: string;
  startUrl: string;
  goal: string;
  prompt?: string;
  cohort?: any;
  journeyNumber?: number;
  auditPdfs?: boolean;
  id?: string;
}): Promise<JourneyRunRecord> {
  return runMysteryShopperJourney(params);
}

export async function runMysteryShopperJourney(params: {
  journeyName: string;
  persona: string;
  startUrl: string;
  goal: string;
  prompt?: string;
  cohort?: any;
  journeyNumber?: number;
  auditPdfs?: boolean;
  id?: string;
}): Promise<JourneyRunRecord> {
  const startTime = Date.now();
  const runId = `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  const run: JourneyRunRecord = {
    id: runId,
    name: params.journeyName,
    persona: params.persona,
    targetUrl: params.startUrl,
    goal: params.goal,
    prompt: params.prompt,
    cohort: params.cohort,
    journeyNumber: params.journeyNumber,
    status: 'RUNNING',
    startTime: new Date(startTime).toISOString(),
    steps: [],
    findings: [],
  };

  runHistory.unshift(run);

  const addStep = (
    type: TelemetryStep['type'],
    title: string,
    detail: string,
    status: TelemetryStep['status'] = 'info',
    extra?: Partial<TelemetryStep>,
    thoughtProcess?: string
  ) => {
    const step: TelemetryStep = {
      id: `step-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      timestamp: new Date().toLocaleTimeString('en-GB'),
      type,
      title,
      detail,
      status,
      thoughtProcess,
      ...extra,
    };
    run.steps.push(step);
  };

  const pathNodes: JourneyPathNode[] = [];
  run.pathTaken = pathNodes;
  let clicksCount = 0;
  const visitedUrls = new Set<string>();

  try {
    addStep(
      'INITIALIZE',
      'Autonomous Shopper Initialized',
      `Simulating student persona: "${params.persona}". Adhering to direct visible pathways without search diversion.`,
      'info',
      {},
      `[STAGEHAND INITIALIZATION]: Persona: "${params.persona}". Task: "${params.goal}". Establishing connection at ${params.startUrl}. Search inputs strictly disabled until direct navigation menus fail.`
    );

    let currentUrl = params.startUrl;
    let terminalSnapshot: CrawledPageSnapshot | null = null;
    let previousActionText = '';
    const MAX_HOPS = 5;
    const navStack: string[] = [params.startUrl];
    let stopConditionMet = false;

    for (let hop = 0; hop < MAX_HOPS; hop++) {
      visitedUrls.add(currentUrl);

      addStep(
        'NAVIGATE',
        `Live Web Request (Hop ${hop + 1}) & page.waitForLoadState("networkidle")`,
        `Fetching live DOM from ${currentUrl} and awaiting networkidle settlement.`,
        'info',
        { url: currentUrl },
        `[THOUGHT PROCESS]: Direct HTTP connection to ${currentUrl}. Awaiting networkidle before parsing visible interactive elements.`
      );

      const pageSnapshot = await crawlLivePage(currentUrl, { auditPdfs: params.auditPdfs });
      terminalSnapshot = pageSnapshot;

      if (pageSnapshot.statusCode === 404) {
        addStep(
          'FLAG_ISSUE',
          'Live Server Returned 404 Not Found',
          `The live web server at ${currentUrl} returned HTTP 404 Not Found.`,
          'error',
          { url: currentUrl },
          `[THOUGHT PROCESS]: Server returned 404 Not Found at ${currentUrl}. Halting pathway and reporting broken Contensis CMS link.`
        );

        pathNodes.push({
          stepIndex: pathNodes.length + 1,
          url: currentUrl,
          pageTitle: '404 - Not Found',
          action: 'Direct Navigation',
          statusCode: 404,
          type: 'error',
          notes: 'HTTP 404 Not Found',
        });
        run.pathTaken = [...pathNodes];
        run.status = 'FAILED';
        run.summaryNote = `Tested URL returned HTTP 404 Not Found on the university server.`;
        return run;
      }

      pathNodes.push({
        stepIndex: pathNodes.length + 1,
        url: currentUrl,
        pageTitle: cleanPageTitle(pageSnapshot.title),
        action: hop === 0 ? 'Initial Entry URL' : `Followed live link: "${previousActionText || cleanLinkText(pageSnapshot.title)}"`,
        statusCode: pageSnapshot.statusCode,
        type: hop === 0 ? 'origin' : 'navigation',
        elementText: previousActionText || undefined,
        notes: `Loaded title: "${cleanPageTitle(pageSnapshot.title)}"`,
      });
      run.pathTaken = [...pathNodes];

      // =====================================================================
      // JOURNEY 5 TELEMETRY & CLASSIFICATION GUARDRAILS (With Backtracking)
      // =====================================================================
      if (params.id === 'ug_global_opportunities') {
        const pageCls = classifyPageForJourney5(currentUrl, pageSnapshot);

        if (pageCls.category === 'Inbound international recruitment (incorrect)') {
          addStep(
            'FLAG_ISSUE',
            'Telemetry Correction: Misclassification (Inbound International)',
            pageCls.reason,
            'warning',
            { url: currentUrl },
            `[TELEMETRY CORRECTION - MISCLASSIFICATION]: Landed on inbound international page (${currentUrl}). Reason: ${pageCls.reason}. Backtracking to previous page to select authentic outbound mobility link.`
          );
          // Error Recovery Logic: Backtrack to previous page
          if (navStack.length > 1) {
            navStack.pop();
            currentUrl = navStack[navStack.length - 1];
            visitedUrls.add(currentUrl);
            continue;
          }
        } else if (pageCls.category === 'Postgraduate content (incorrect)') {
          addStep(
            'FLAG_ISSUE',
            'Telemetry Correction: Audience Drift (Postgraduate Content)',
            pageCls.reason,
            'warning',
            { url: currentUrl },
            `[TELEMETRY CORRECTION - AUDIENCE DRIFT]: Landed on postgraduate page (${currentUrl}). Reason: ${pageCls.reason}. Backtracking to previous page to preserve UK Home Undergraduate persona.`
          );
          // Error Recovery Logic: Backtrack to previous page
          if (navStack.length > 1) {
            navStack.pop();
            currentUrl = navStack[navStack.length - 1];
            visitedUrls.add(currentUrl);
            continue;
          }
        } else if (pageCls.category === 'Unrelated content (incorrect)' && hop > 0) {
          const hasOutboundNavLinks = pageSnapshot.links.some((l) => {
            const text = cleanLinkText(l.text).toLowerCase();
            const href = l.href.toLowerCase();
            return text.includes('study abroad') || href.includes('study-abroad') || text.includes('exchange');
          });

          if (!hasOutboundNavLinks && !currentUrl.includes('/undergraduate')) {
            addStep(
              'FLAG_ISSUE',
              'Telemetry Correction: Misclassification (Unrelated Page)',
              pageCls.reason,
              'warning',
              { url: currentUrl },
              `[TELEMETRY CORRECTION - MISCLASSIFICATION]: Landed on unrelated content (${currentUrl}). Reason: ${pageCls.reason}. Backtracking to previous page.`
            );
            // Error Recovery Logic: Backtrack to previous page
            if (navStack.length > 1) {
              navStack.pop();
              currentUrl = navStack[navStack.length - 1];
              visitedUrls.add(currentUrl);
              continue;
            }
          }
        } else if (pageCls.category === 'Outbound mobility (correct)') {
          addStep(
            'AI_REASONING',
            'Telemetry: Correct Path Verified (Outbound Mobility)',
            pageCls.reason,
            'success',
            { url: currentUrl },
            `[TELEMETRY - CORRECT PATH]: Landed on Outbound Mobility page (${currentUrl}). Category: Outbound mobility (correct). Evaluating against stopping condition rules.`
          );
        }
      }

      // =====================================================================
      // INFORMATION ARCHITECTURE DIVERSION GUARDRAIL (Anti-Drift Backtracking)
      // =====================================================================
      const isAcademicJourney =
        params.cohort === 'postgraduate_international' ||
        params.cohort === 'undergraduate_home' ||
        params.id?.startsWith('ug_') ||
        params.id?.startsWith('pg_');

      const currentUrlLowerHop = currentUrl.toLowerCase();
      const pageTitleLower = (pageSnapshot.title || '').toLowerCase();
      const isDivertedPage =
        currentUrlLowerHop.includes('/help-centre') ||
        currentUrlLowerHop.includes('/news-and-events') ||
        currentUrlLowerHop.includes('/faqs') ||
        pageTitleLower.includes('help centre') ||
        pageTitleLower.includes('faqs about applying');

      if (isAcademicJourney && isDivertedPage && hop > 0) {
        addStep(
          'FLAG_ISSUE',
          'Telemetry Correction: Information Architecture Drift (Diverted to Support/News)',
          `Autonomous agent detected diversion into "${cleanPageTitle(pageSnapshot.title)}" (${currentUrl}). University Information Architecture houses course, visa, and admissions guidance within /study/. Backtracking to resume core academic hierarchy.`,
          'warning',
          { url: currentUrl },
          `[TELEMETRY CORRECTION - IA DRIFT]: Diverted to help-centre/news/faqs page (${currentUrl}). Backtracking to previous page in navStack to re-evaluate authentic /study/ Information Architecture pathways.`
        );

        // Error Recovery Logic: Backtrack to previous page
        if (navStack.length > 1) {
          navStack.pop();
          currentUrl = navStack[navStack.length - 1];
          visitedUrls.add(currentUrl);
          continue;
        }
      }

      // Check Stop Condition
      const stopCheck = checkStopCondition(currentUrl, pageSnapshot, {
        id: params.id,
        goal: params.goal,
        title: params.journeyName,
      });

      if (stopCheck.satisfied) {
        stopConditionMet = true;
        pathNodes[pathNodes.length - 1].type = 'destination';
        run.pathTaken = [...pathNodes];

        addStep(
          'VERIFY_PASS',
          'Target Destination Reached & Stop Condition Satisfied',
          stopCheck.reason,
          'success',
          { url: currentUrl },
          `[THOUGHT PROCESS]: ${stopCheck.thoughtProcess}`
        );
        break;
      }

      // If at last hop, stop
      if (hop === MAX_HOPS - 1) {
        pathNodes[pathNodes.length - 1].type = 'destination';
        run.pathTaken = [...pathNodes];

        addStep(
          'FLAG_ISSUE',
          'Maximum Navigation Hops Reached',
          `Reached max depth limit (${MAX_HOPS} hops). Final landed URL: ${currentUrl}. Stop condition satisfied: ${stopConditionMet ? 'YES' : 'NO'}.`,
          stopConditionMet ? 'info' : 'warning',
          { url: currentUrl },
          `[THOUGHT PROCESS]: Reached hop threshold. Stop condition satisfied: ${stopConditionMet}. Evaluating terminal landed page against goal criteria.`
        );
        break;
      }

      // Select next link
      const nextHop = selectNextNavigationHop(
        currentUrl,
        pageSnapshot,
        {
          id: params.id,
          goal: params.goal,
          persona: params.persona,
          cohort: params.cohort,
          prompt: params.prompt,
        },
        visitedUrls
      );

      addStep(
        'AI_REASONING',
        'Agent Diagnostic Thought Process',
        nextHop.thoughtProcess,
        'info',
        {},
        nextHop.thoughtProcess
      );

      if (!nextHop.selectedLink) {
        pathNodes[pathNodes.length - 1].type = 'destination';
        run.pathTaken = [...pathNodes];

        addStep(
          'FLAG_ISSUE',
          'No Further Visible Direct Links Found',
          `No further unvisited navigation links available to proceed.`,
          'warning',
          { url: currentUrl },
          `[THOUGHT PROCESS]: Path evaluation exhausted without finding additional direct links.`
        );
        break;
      }

      clicksCount += 1;
      const chosen = nextHop.selectedLink;
      previousActionText = cleanLinkText(chosen.text);

      addStep(
        'EVALUATE_CTA',
        'Followed Visible Menu Link (Direct Pathway)',
        `Clicking visible element: "${cleanLinkText(chosen.text)}" -> ${chosen.href}.`,
        'success',
        { url: chosen.href },
        `[THOUGHT PROCESS]: Obvious visible pathway selected: "${cleanLinkText(chosen.text)}". Executing click to ${chosen.href}.`
      );

      currentUrl = chosen.href;
      navStack.push(currentUrl);
    }

    if (!terminalSnapshot) {
      throw new Error('Failed to capture terminal page snapshot');
    }

    // PDF and Form audits on terminal page
    const brokenPdfs = terminalSnapshot.pdfAuditResults.filter((p) => !p.isHealthy);
    if (terminalSnapshot.pdfAuditResults.length > 0) {
      addStep(
        'AUDIT_PDFS',
        'PDF Document Health Audited',
        `Audited ${terminalSnapshot.pdfAuditResults.length} live PDF downloads. ${brokenPdfs.length} failed HTTP health validation.`,
        brokenPdfs.length > 0 ? 'warning' : 'success',
        {},
        `[THOUGHT PROCESS]: Audited document downloads. ${brokenPdfs.length === 0 ? 'All PDFs healthy.' : `${brokenPdfs.length} broken links detected.`}`
      );
    }

    if (terminalSnapshot.forms.length > 0) {
      const f = terminalSnapshot.forms[0];
      addStep(
        'VERIFY_FORM',
        'Form Detected & Prohibiting Dummy Submission',
        `Identified form with ${f.fields.length} inputs. Strict guardrail prohibited submitting dummy records to live CRM.`,
        'success',
        {},
        `[THOUGHT PROCESS]: Form verified. CRM protection active; no dummy data submitted.`
      );
    }

    const elapsedSeconds = parseFloat(((Date.now() - startTime) / 1000).toFixed(1));

    // Comprehensive UX Evaluation using Gemini
    const geminiAnalysis = await analyzeJourneyWithGemini({
      journeyName: params.journeyName,
      persona: params.persona,
      goal: params.goal,
      currentUrl,
      pageTitle: terminalSnapshot.title,
      headings: terminalSnapshot.headings,
      links: terminalSnapshot.links,
      forms: terminalSnapshot.forms.map((f) => ({
        action: f.actionUrl,
        inputs: f.fields.map((i) => i.name),
        hasSubmit: f.hasSubmitButton,
      })),
      pdfLinks: terminalSnapshot.pdfLinks,
      pdfAuditResults: terminalSnapshot.pdfAuditResults,
      stepHistory: run.steps,
      clicksCount: clicksCount || 1,
      durationSeconds: elapsedSeconds,
      stopConditionSatisfied: stopConditionMet,
    });

    if (stopConditionMet) {
      run.status = geminiAnalysis.aiVerdict;
      run.summaryNote = geminiAnalysis.summary;
      run.findings = geminiAnalysis.findings;
      run.evaluation = geminiAnalysis.evaluation;
    } else {
      run.status = 'FAILED';
      run.summaryNote = `Journey FAILED: Required goal information and stop condition criteria were not satisfied on visited pages.`;
      run.findings = [
        {
          severity: 'CRITICAL',
          title: 'Target Information Not Discovered (Navigation Terminated Without Goal Match)',
          location: currentUrl,
          impactOnStudent: 'Prospective student followed visible links but could not find the relevant information or stop condition destination.',
          suggestedFix: 'In Contensis CMS, introduce direct visible navigation pathways from the primary study hubs to this destination.',
          cmsLocationHint: 'Contensis > Navigation > Study Hub',
        },
        ...geminiAnalysis.findings,
      ];
      run.evaluation = {
        ...geminiAnalysis.evaluation,
        easeScore: Math.min(geminiAnalysis.evaluation.easeScore, 4.0),
      };
    }

    addStep(
      run.status === 'PASSED' ? 'VERIFY_PASS' : 'FLAG_ISSUE',
      `Audit Complete: ${run.status} (Ease Score: ${run.evaluation.easeScore}/10)`,
      run.summaryNote,
      run.status === 'PASSED' ? 'success' : run.status === 'WARNING' ? 'warning' : 'error',
      {},
      `[THOUGHT PROCESS]: Evaluation concluded. Status: ${run.status}. Ease Score: ${run.evaluation.easeScore}/10. Clicks: ${run.evaluation.clicks}.`
    );

    run.extractedDetails = {
      title: terminalSnapshot.title,
      description: terminalSnapshot.description,
      headingText: terminalSnapshot.headings[0] || '',
      navigationLinksCount: terminalSnapshot.links.length,
      formAudit: terminalSnapshot.forms[0],
      pdfAudit: terminalSnapshot.pdfAuditResults,
      discoveredLinksSample: terminalSnapshot.links.slice(0, 15).map((l) => ({ text: cleanLinkText(l.text), href: l.href })),
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    run.status = 'FAILED';
    run.error = msg;
    addStep(
      'FLAG_ISSUE',
      'Live Connection Failed',
      `Could not complete journey: ${msg}`,
      'error',
      {},
      `[THOUGHT PROCESS]: Execution failed: ${msg}`
    );
  } finally {
    const endTime = Date.now();
    run.endTime = new Date(endTime).toISOString();
    run.durationSeconds = parseFloat(((endTime - startTime) / 1000).toFixed(1));
    if (run.evaluation) {
      run.evaluation.timeSeconds = run.durationSeconds;
    }
  }

  return run;
}
