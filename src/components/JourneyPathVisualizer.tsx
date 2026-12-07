import React, { useState } from 'react';
import {
  ArrowRight,
  ExternalLink,
  Copy,
  Check,
  CheckCircle2,
  AlertCircle,
  XCircle,
  CornerDownRight,
  Navigation2,
  Globe,
  Share2,
} from 'lucide-react';
import { JourneyRunRecord, JourneyPathNode } from '../types.js';
import { derivePathTaken, formatUrlForDisplay } from '../utils/pathHelper.js';

interface JourneyPathVisualizerProps {
  run: JourneyRunRecord;
}

export const JourneyPathVisualizer: React.FC<JourneyPathVisualizerProps> = ({ run }) => {
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [copiedFullPath, setCopiedFullPath] = useState(false);

  const pathNodes = derivePathTaken(run);

  const copyUrl = (url: string) => {
    navigator.clipboard.writeText(url);
    setCopiedUrl(url);
    setTimeout(() => setCopiedUrl(null), 2000);
  };

  const copyEntirePath = () => {
    const textPath = pathNodes
      .map((node, i) => `${i + 1}. [${node.statusCode || 200}] ${node.action}: ${node.url} ("${node.pageTitle}")`)
      .join('\n → ');
    navigator.clipboard.writeText(textPath);
    setCopiedFullPath(true);
    setTimeout(() => setCopiedFullPath(false), 2000);
  };

  const isRunning = run.status === 'RUNNING';

  return (
    <div className="bg-[#0B1238] border border-[#1E2C7A] rounded-xl overflow-hidden shadow-lg shadow-[#080C26]">
      {/* Header bar of Path Taken */}
      <div className="px-4 py-3 bg-[#0E1647] border-b border-[#1E2C7A] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="p-1.5 rounded-lg bg-[#1D4CF2]/20 text-[#82DAF4] border border-[#1D4CF2]/50">
            <Navigation2 className="w-4 h-4 text-[#82DAF4]" />
          </span>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-white">
                Live Journey Path Taken
              </h3>
              <span className="text-[11px] font-mono text-[#D7F777] bg-[#141F59] px-2 py-0.5 rounded border border-[#283B96]">
                {pathNodes.length} {pathNodes.length === 1 ? 'Hop' : 'Hops'}
              </span>
            </div>
            <p className="text-[11px] text-slate-300 mt-0.5">
              Exact sequence of URLs, navigation transitions, and HTTP status codes recorded during this run
            </p>
          </div>
        </div>

        <button
          onClick={copyEntirePath}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#141F59] hover:bg-[#1D2C7A] text-slate-300 hover:text-white text-xs font-medium border border-[#283B96] transition"
          title="Copy complete route trace to clipboard"
        >
          {copiedFullPath ? (
            <>
              <Check className="w-3.5 h-3.5 text-[#7AE3CA]" />
              <span className="text-[#7AE3CA]">Path Copied</span>
            </>
          ) : (
            <>
              <Share2 className="w-3.5 h-3.5 text-[#82DAF4]" />
              <span>Copy Path Trail</span>
            </>
          )}
        </button>
      </div>

      {/* Nodes visualization */}
      <div className="p-4 sm:p-5">
        <div className="flex flex-col lg:flex-row items-stretch gap-3 lg:gap-4 relative">
          {pathNodes.map((node, index) => {
            const isFirst = index === 0;
            const isLast = index === pathNodes.length - 1;
            const { host, path } = formatUrlForDisplay(node.url);

            const isDead = node.statusCode === 404 || node.type === 'error';
            const isRedirect = node.statusCode === 301 || node.statusCode === 302 || node.type === 'redirect';
            const isSuccess = node.statusCode >= 200 && node.statusCode < 300;

            const cardBorder = isDead
              ? 'border-[#F5B6DC]/50 bg-[#F5B6DC]/10 shadow-[#F5B6DC]/10'
              : isLast
              ? 'border-[#D7F777]/50 bg-[#0E1647] shadow-md shadow-[#D7F777]/10'
              : 'border-[#1E2C7A] bg-[#0E1647]/70';

            const statusBadgeClass = isDead
              ? 'bg-[#F5B6DC] text-[#0E1647]'
              : isRedirect
              ? 'bg-[#1D4CF2] text-white'
              : 'bg-[#7AE3CA] text-[#0E1647]';

            const StatusIcon = isDead
              ? XCircle
              : isRedirect
              ? CornerDownRight
              : CheckCircle2;

            return (
              <React.Fragment key={node.url + index}>
                {/* Connector Arrow (Desktop horizontal, mobile vertical) */}
                {index > 0 && (
                  <div className="flex items-center justify-center lg:py-0 py-1">
                    <div className="flex lg:flex-col items-center gap-1 text-[#82DAF4]">
                      <div className="h-0.5 lg:h-4 w-6 lg:w-0.5 bg-[#1D4CF2]/60 hidden sm:block"></div>
                      <div className="p-1 rounded-full bg-[#141F59] border border-[#1D4CF2] text-[#82DAF4] shadow-sm">
                        <ArrowRight className="w-3.5 h-3.5 lg:rotate-0 rotate-90" />
                      </div>
                      <div className="h-0.5 lg:h-4 w-6 lg:w-0.5 bg-[#1D4CF2]/60 hidden sm:block"></div>
                    </div>
                  </div>
                )}

                {/* Node Card */}
                <div
                  className={`flex-1 min-w-0 p-3.5 sm:p-4 rounded-xl border ${cardBorder} flex flex-col justify-between transition-all`}
                >
                  <div>
                    {/* Top row: step index + tag + HTTP status code */}
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <div className="flex items-center gap-2">
                        <span className="w-5 h-5 rounded-full bg-[#141F59] text-[10px] font-extrabold text-[#D7F777] flex items-center justify-center border border-[#283B96]">
                          {index + 1}
                        </span>
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-300">
                          {isFirst
                            ? 'Starting Point'
                            : isRedirect
                            ? 'Redirect'
                            : isLast
                            ? 'Destination Reached'
                            : 'Navigation Hop'}
                        </span>
                      </div>

                      <span
                        className={`text-[10px] font-mono font-extrabold px-2 py-0.5 rounded flex items-center gap-1 shrink-0 ${statusBadgeClass}`}
                      >
                        <StatusIcon className="w-3 h-3" />
                        <span>HTTP {node.statusCode || 200}</span>
                      </span>
                    </div>

                    {/* Page title */}
                    <h4 className="text-xs sm:text-sm font-bold text-white line-clamp-2 leading-snug">
                      {node.pageTitle || (isFirst ? 'University of Hull Homepage' : 'Destination Page')}
                    </h4>

                    {/* Action that triggered this node */}
                    <div className="mt-2 text-[11px] text-[#82DAF4] flex items-start gap-1.5 font-medium">
                      <CornerDownRight className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#D7F777]" />
                      <span className="line-clamp-2">{node.action}</span>
                    </div>
                  </div>

                  {/* URL Monospace Box */}
                  <div className="mt-3 pt-2.5 border-t border-[#1E2C7A]/80">
                    <div className="flex items-center justify-between gap-2 bg-[#080C26] p-2 rounded-lg border border-[#1E2C7A]">
                      <div className="min-w-0 flex-1">
                        <div className="text-[10px] text-slate-400 font-mono flex items-center gap-1 truncate">
                          <Globe className="w-3 h-3 text-[#82DAF4] shrink-0" />
                          <span className="text-slate-400">{host}</span>
                        </div>
                        <div className="text-[11px] font-mono text-[#D7F777] font-semibold truncate" title={node.url}>
                          {path}
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          onClick={() => copyUrl(node.url)}
                          className="p-1.5 rounded hover:bg-[#141F59] text-slate-400 hover:text-white transition"
                          title="Copy URL"
                        >
                          {copiedUrl === node.url ? (
                            <Check className="w-3.5 h-3.5 text-[#7AE3CA]" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <a
                          href={node.url}
                          target="_blank"
                          rel="noreferrer"
                          className="p-1.5 rounded hover:bg-[#141F59] text-slate-400 hover:text-[#82DAF4] transition"
                          title="Open live page in new window"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    </div>

                    {node.notes && (
                      <p className="text-[10px] text-slate-400 mt-1.5 leading-tight line-clamp-2 italic">
                        {node.notes}
                      </p>
                    )}
                  </div>
                </div>
              </React.Fragment>
            );
          })}
        </div>

        {/* Live Running Indicator if still in flight */}
        {isRunning && (
          <div className="mt-3 p-2.5 rounded-lg bg-[#141F59]/80 border border-[#1D4CF2] flex items-center justify-between text-xs text-[#82DAF4]">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-[#82DAF4] animate-ping"></span>
              <span>Evaluating live DOM and verifying subsequent CTA links...</span>
            </div>
            <span className="text-[11px] font-mono text-slate-300">Live navigation active</span>
          </div>
        )}
      </div>
    </div>
  );
};

/**
 * Compact inline path breadcrumb for use in journey list cards
 */
export const JourneyPathBreadcrumb: React.FC<{ run: JourneyRunRecord }> = ({ run }) => {
  const nodes = derivePathTaken(run);
  if (nodes.length === 0) return null;

  const firstNode = nodes[0];
  const lastNode = nodes[nodes.length - 1];

  const firstPath = formatUrlForDisplay(firstNode.url).path;
  const lastPath = formatUrlForDisplay(lastNode.url).path;

  const isFailed = run.status === 'FAILED';

  return (
    <div className="flex items-center gap-1.5 text-[10px] font-mono text-slate-400 truncate mt-1">
      <span className="text-[#82DAF4] truncate max-w-[120px]">{firstPath === '/' ? 'hull.ac.uk' : firstPath}</span>
      {nodes.length > 1 && (
        <>
          <ArrowRight className="w-2.5 h-2.5 text-slate-500 shrink-0" />
          <span
            className={`truncate max-w-[140px] font-semibold ${
              isFailed ? 'text-[#F5B6DC]' : 'text-[#D7F777]'
            }`}
          >
            {lastPath}
          </span>
        </>
      )}
    </div>
  );
};
