import { JourneyRunRecord, JourneyPathNode } from '../types.js';

/**
 * Ensures a reliable, backwards-compatible path taken array for any journey run.
 */
export function derivePathTaken(run: JourneyRunRecord): JourneyPathNode[] {
  if (run.pathTaken && run.pathTaken.length > 0) {
    return run.pathTaken;
  }

  const nodes: JourneyPathNode[] = [];
  const startUrl = run.targetUrl || 'https://www.hull.ac.uk';

  // Check if run failed on 404
  const is404 =
    run.status === 'FAILED' &&
    (Boolean(run.error?.includes('404')) ||
      Boolean(run.summaryNote?.includes('404')) ||
      run.steps.some((s) => s.detail?.includes('404')));

  if (is404) {
    nodes.push({
      stepIndex: 1,
      url: startUrl,
      pageTitle: '404 - Not Found',
      action: 'Direct Navigation',
      statusCode: 404,
      type: 'error',
      notes: 'HTTP 404 Not Found: URL does not physically exist on university live server.',
    });
    return nodes;
  }

  // Look for redirect step
  const redirectStep = run.steps.find((s) => s.title.includes('Redirect') && s.url);
  if (redirectStep && redirectStep.url && redirectStep.url !== startUrl) {
    nodes.push({
      stepIndex: 1,
      url: startUrl,
      pageTitle: 'Redirect Initiated',
      action: 'Initial Request (Redirected)',
      statusCode: 301,
      type: 'redirect',
      notes: `Server redirected ${startUrl} -> ${redirectStep.url}`,
    });
    nodes.push({
      stepIndex: 2,
      url: redirectStep.url,
      pageTitle: 'Entry Page',
      action: 'Landed on Entry Page',
      statusCode: 200,
      type: 'origin',
      notes: 'Redirect destination reached',
    });
  } else {
    const pageParsedStep = run.steps.find((s) => s.title.includes('Live Page Parsed'));
    const titleMatch = pageParsedStep?.detail?.match(/Loaded live title: "(.*?)"/);
    nodes.push({
      stepIndex: 1,
      url: startUrl,
      pageTitle: titleMatch ? titleMatch[1] : (startUrl === 'https://www.hull.ac.uk' ? 'University of Hull Homepage' : startUrl),
      action: 'Initial Entry URL',
      statusCode: 200,
      type: 'origin',
      notes: 'Initial navigation request',
    });
  }

  // Look for followed CTA or in-page link
  const ctaStep = run.steps.find((s) => s.type === 'EVALUATE_CTA' || s.title.includes('Followed Live Link'));
  const destStep = run.steps.find((s) => s.title.includes('Destination Page Loaded'));

  if (ctaStep && ctaStep.url) {
    const linkMatch = ctaStep.detail?.match(/Identified live element: "(.*?)"/);
    const destTitleMatch = destStep?.detail?.match(/reached "(.*?)"/);

    nodes.push({
      stepIndex: nodes.length + 1,
      url: ctaStep.url,
      pageTitle: destTitleMatch ? destTitleMatch[1] : (run.extractedDetails?.title || 'Destination Page'),
      action: linkMatch ? `Clicked: "${linkMatch[1]}"` : 'Followed In-Page Navigation',
      statusCode: 200,
      type: 'destination',
      elementText: linkMatch ? linkMatch[1] : undefined,
      notes: 'Navigated from live DOM link',
    });
  } else if (nodes.length === 1) {
    nodes[0].type = 'destination';
  }

  return nodes;
}

/**
 * Formats a long URL into a clean, human-readable path string (e.g. /life-at-hull/accommodation)
 */
export function formatUrlForDisplay(fullUrl: string): { host: string; path: string } {
  try {
    const u = new URL(fullUrl);
    return {
      host: u.hostname,
      path: (u.pathname + u.search) || '/',
    };
  } catch {
    return {
      host: 'hull.ac.uk',
      path: fullUrl,
    };
  }
}
