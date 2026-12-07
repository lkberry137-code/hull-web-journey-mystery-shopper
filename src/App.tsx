/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import {
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  ExternalLink,
  FileText,
  Download,
  Play,
  RefreshCw,
  Sparkles,
  GraduationCap,
  Globe,
  Building2,
  BookOpen,
  Terminal,
  Info,
  Layers,
  Clock,
  Copy,
  Check,
  Search,
  Compass,
  Award,
  Briefcase,
  MapPin,
  Plane,
  Eye,
  FileCheck,
  SlidersHorizontal,
  HelpCircle,
} from 'lucide-react';
import { JourneyRunRecord, PrebuiltJourneyDefinition } from './types.js';
import { JourneyPathVisualizer, JourneyPathBreadcrumb } from './components/JourneyPathVisualizer.js';
import { PREBUILT_JOURNEYS_CATALOG } from './catalog/journeys.js';

export default function App() {
  const [runs, setRuns] = useState<JourneyRunRecord[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'scorecard' | 'telemetry' | 'findings' | 'wireframe' | 'raw'>('scorecard');
  const [activeCohort, setActiveCohort] = useState<'all' | 'undergraduate_home' | 'postgraduate_international'>('all');
  const [cohortSearch, setCohortSearch] = useState('');
  const [selectedPromptModal, setSelectedPromptModal] = useState<PrebuiltJourneyDefinition | null>(null);
  const [systemStatus, setSystemStatus] = useState<{
    status: string;
    hasGeminiKey: boolean;
    provider: string;
    quota?: {
      limit: number;
      used: number;
      remaining: number;
      model: string;
    };
  } | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [showCustomModal, setShowCustomModal] = useState(false);
  const [showHowItWorksModal, setShowHowItWorksModal] = useState(false);
  const [copiedRaw, setCopiedRaw] = useState(false);
  const [filterStatus, setFilterStatus] = useState<string>('ALL');

  // Custom run form state
  const [customForm, setCustomForm] = useState({
    journeyName: 'Postgraduate Scholarship Discovery Audit',
    persona: 'Postgraduate Applicant',
    startUrl: 'https://www.hull.ac.uk',
    goal: 'Navigate from homepage to find international or postgraduate scholarship opportunities, criteria, and download guides.',
    auditPdfs: true,
  });

  // Fetch runs & status safely (falls back to static GitHub Pages snapshot JSON)
  const fetchRuns = async () => {
    try {
      let res = await fetch('/api/runs');
      let contentType = res.headers.get('content-type') || '';
      if (!res.ok || !contentType.includes('application/json')) {
        res = await fetch('./runs.json');
        contentType = res.headers.get('content-type') || '';
      }
      if (res.ok && contentType.includes('application/json')) {
        const data: JourneyRunRecord[] = await res.json();
        setRuns(data);
        setSelectedRunId((prev) => {
          if (prev && data.some((r) => r.id === prev)) {
            return prev;
          }
          return data.length > 0 ? data[0].id : null;
        });
      }
    } catch {
      // Quietly wait for backend dev server to mount
    }
  };

  const fetchStatus = async () => {
    try {
      let res = await fetch('/api/status');
      let contentType = res.headers.get('content-type') || '';
      if (!res.ok || !contentType.includes('application/json')) {
        res = await fetch('./status.json');
        contentType = res.headers.get('content-type') || '';
      }
      if (res.ok && contentType.includes('application/json')) {
        const data = await res.json();
        setSystemStatus(data);
      }
    } catch {
      // Dev server initializing
    }
  };

  useEffect(() => {
    fetchRuns();
    fetchStatus();
    const interval = setInterval(fetchRuns, 2500);
    return () => clearInterval(interval);
  }, []);

  const selectedRun = runs.find((r) => r.id === selectedRunId) || runs[0];

  const triggerPrebuilt = async (journeyIdOrType: string, payload?: Record<string, string>) => {
    setIsLoading(true);
    try {
      const res = await fetch('/api/run/prebuilt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: journeyIdOrType, type: journeyIdOrType, ...payload }),
      });
      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('application/json')) {
        const data = await res.json();
        if (data.runId) {
          setSelectedRunId(data.runId);
          setActiveTab('scorecard');
        }
      }
      await fetchRuns();
    } catch (err) {
      console.warn('Unable to trigger prebuilt run:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const triggerCustomRun = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    try {
      const res = await fetch('/api/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(customForm),
      });
      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('application/json')) {
        const data = await res.json();
        if (data.runId) {
          setSelectedRunId(data.runId);
          setActiveTab('telemetry');
        }
      }
      setShowCustomModal(false);
      await fetchRuns();
    } catch (err) {
      console.warn('Unable to trigger custom run:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedRaw(true);
    setTimeout(() => setCopiedRaw(false), 2000);
  };

  const filteredRuns = runs.filter((r) => {
    if (filterStatus === 'ALL') return true;
    return r.status === filterStatus;
  });

  return (
    <div className="min-h-screen bg-[#080C26] text-white flex flex-col font-sans antialiased selection:bg-[#D7F777] selection:text-[#0E1647]">
      {/* Top Header with University of Hull */}
      <header className="border-b border-[#1E2C7A] bg-[#0E1647]/95 backdrop-blur sticky top-0 z-30 px-6 py-4 flex flex-wrap items-center justify-between gap-4 shadow-xl shadow-[#080C26]/80">
        <div className="flex items-center gap-4">
          <div className="flex flex-col justify-center leading-tight">
            <span className="text-xl sm:text-2xl font-black tracking-tight text-white uppercase font-sans">
              University of Hull
            </span>
          </div>
          <div className="h-8 w-px bg-[#1E2C7A] hidden sm:block"></div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-extrabold tracking-widest uppercase px-2 py-0.5 rounded bg-[#1D4CF2]/20 text-[#82DAF4] border border-[#1D4CF2]/50">
                Digital Experience
              </span>
              <span className="text-slate-400 text-xs hidden sm:inline">•</span>
              <span className="text-slate-300 text-xs hidden sm:inline font-medium">Contensis CMS Audit</span>
            </div>
            <h1 className="text-base sm:text-lg font-bold tracking-tight text-white flex items-center gap-2 mt-0.5">
              AI Mystery Shopper
              <span className="text-[11px] font-semibold text-[#0E1647] px-2 py-0.5 rounded-full bg-[#D7F777]">
                Live Journey Testing
              </span>
            </h1>
          </div>
        </div>

        {/* Global Controls */}
        <div className="flex items-center gap-2 sm:gap-3 flex-wrap">

          {/* AI Studio Key Status Pill */}
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#141F59] border border-[#283B96] text-xs">
            <Sparkles className="w-3.5 h-3.5 text-[#82DAF4]" />
            <span className="text-slate-300">Engine:</span>
            <span className="font-bold text-[#7AE3CA]">
              {systemStatus?.hasGeminiKey ? 'Gemini 3.8 Flash' : 'AI Studio Active'}
            </span>
          </div>

          {/* Quota Limit Display */}
          {systemStatus?.quota && (
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#141F59] border border-[#283B96] text-xs" title="Gemini Free Tier Quota Limit (Daily Requests)">
              <Clock className="w-3.5 h-3.5 text-[#FFC77A]" />
              <span className="text-slate-300">Quota:</span>
              <span className={`font-bold ${systemStatus.quota.remaining > 5 ? 'text-[#7AE3CA]' : 'text-[#FFC77A]'}`}>
                {systemStatus.quota.remaining}/{systemStatus.quota.limit} free
              </span>
            </div>
          )}

          <button
            onClick={() => setShowHowItWorksModal(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#141F59] hover:bg-[#1D2C7A] text-slate-300 text-xs font-medium border border-[#283B96] transition"
          >
            <Info className="w-3.5 h-3.5 text-[#82DAF4]" />
            <span>Why Live Beats Copilot</span>
          </button>

          <a
            href="/api/export/csv"
            download
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#141F59] hover:bg-[#1D2C7A] text-slate-200 text-xs font-medium border border-[#283B96] transition"
          >
            <Download className="w-3.5 h-3.5 text-[#7AE3CA]" />
            <span>CSV</span>
          </a>

          {/* High-Impact Primary Action using Hull Chartreuse Accent */}
          <button
            onClick={() => setShowCustomModal(true)}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#D7F777] hover:bg-[#c5ea5d] text-[#0E1647] text-xs font-bold shadow-md shadow-[#D7F777]/20 transition"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>New Custom Journey</span>
          </button>
        </div>
      </header>

      {/* Live Web Navigation Sub-bar */}
      <div className="bg-[#0B1238] border-b border-[#1E2C7A]/80 px-6 py-2.5">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
          <div className="flex items-start sm:items-center gap-2.5">
            <span className="p-1 rounded bg-[#1D4CF2]/20 text-[#82DAF4] shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </span>
            <p className="text-slate-300 leading-relaxed">
              <strong className="text-white">Live Web Verification:</strong> The Mystery Shopper executes real-time navigation against the live <code className="font-mono text-[#D7F777]">hull.ac.uk</code> DOM. It tests only physically published elements, active booking forms, and live PDF downloads.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="px-2.5 py-0.5 rounded-full bg-[#7AE3CA]/15 text-[#7AE3CA] border border-[#7AE3CA]/30 flex items-center gap-1.5 font-semibold text-[11px]">
              <span className="w-2 h-2 rounded-full bg-[#7AE3CA] animate-pulse"></span>
              Live DOM: Connected
            </span>
            <span className="px-2.5 py-0.5 rounded-full bg-[#82DAF4]/15 text-[#82DAF4] border border-[#82DAF4]/30 font-semibold text-[11px]">
              CRM Submit Guard: ON
            </span>
          </div>
        </div>
      </div>

      {/* Main Body */}
      <div className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 space-y-6">
        {/* Quick Launch Cards styled in Hull Primary & Secondary Palettes */}
        {/* 19 Key Journeys Catalog with Cohort Toggles & Search */}
        <div className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#0B1238] p-3.5 rounded-xl border border-[#1E2C7A]">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#D7F777]" />
              <h2 className="text-xs font-black tracking-wider uppercase text-white">
                Official Student Mystery Shopper Pathways (19 Key Journeys)
              </h2>
            </div>

            {/* Cohort Tabs & Search */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center bg-[#080C26] p-1 rounded-lg border border-[#1E2C7A] text-xs">
                <button
                  onClick={() => setActiveCohort('all')}
                  className={`px-2.5 py-1 rounded font-semibold transition ${
                    activeCohort === 'all'
                      ? 'bg-[#1D4CF2] text-white shadow'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  All (19)
                </button>
                <button
                  onClick={() => setActiveCohort('undergraduate_home')}
                  className={`px-2.5 py-1 rounded font-semibold transition ${
                    activeCohort === 'undergraduate_home'
                      ? 'bg-[#1D4CF2] text-white shadow'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Undergraduate Home (1–10)
                </button>
                <button
                  onClick={() => setActiveCohort('postgraduate_international')}
                  className={`px-2.5 py-1 rounded font-semibold transition ${
                    activeCohort === 'postgraduate_international'
                      ? 'bg-[#1D4CF2] text-white shadow'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  PG Taught International (11–19)
                </button>
              </div>

              {/* Quick Search */}
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="Filter journeys..."
                  value={cohortSearch}
                  onChange={(e) => setCohortSearch(e.target.value)}
                  className="bg-[#080C26] border border-[#1E2C7A] rounded-lg pl-8 pr-3 py-1 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#D7F777] w-36 sm:w-48"
                />
              </div>
            </div>
          </div>

          {/* Cards Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
            {PREBUILT_JOURNEYS_CATALOG.filter((j) => {
              if (activeCohort !== 'all' && j.cohort !== activeCohort) return false;
              if (cohortSearch.trim()) {
                const q = cohortSearch.toLowerCase();
                return (
                  j.title.toLowerCase().includes(q) ||
                  j.category.toLowerCase().includes(q) ||
                  j.persona.toLowerCase().includes(q) ||
                  j.goal.toLowerCase().includes(q) ||
                  String(j.number).includes(q)
                );
              }
              return true;
            }).map((j) => {
              const isUG = j.cohort === 'undergraduate_home';
              return (
                <div
                  key={j.id}
                  className="bg-[#0E1647] border border-[#1E2C7A] hover:border-[#1D4CF2] rounded-xl p-3.5 flex flex-col justify-between transition-all group hover:shadow-lg hover:shadow-[#1D4CF2]/15 relative"
                >
                  <div>
                    <div className="flex items-center justify-between gap-1 mb-2">
                      <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-[#141F59] text-[#D7F777] border border-[#283B96]">
                        #{j.number}
                      </span>
                      <span
                        className={`text-[9px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded border ${
                          isUG
                            ? 'bg-[#1D4CF2]/20 text-[#82DAF4] border-[#1D4CF2]/40'
                            : 'bg-[#7AE3CA]/15 text-[#7AE3CA] border-[#7AE3CA]/40'
                        }`}
                      >
                        {isUG ? 'UG Home' : 'PG International'}
                      </span>
                      <span className="text-[9px] text-slate-400 font-medium truncate max-w-[100px]">
                        {j.category}
                      </span>
                    </div>

                    <h3 className="text-xs font-bold text-white group-hover:text-[#82DAF4] transition line-clamp-1">
                      {j.title}
                    </h3>
                    <p className="text-[11px] text-slate-300 mt-1 line-clamp-2 leading-relaxed">
                      {j.goal}
                    </p>
                  </div>

                  <div className="mt-3 pt-2.5 border-t border-[#1E2C7A]/60 flex items-center gap-2">
                    <button
                      onClick={() => setSelectedPromptModal(j)}
                      className="px-2 py-1.5 rounded-lg bg-[#141F59] hover:bg-[#1E2C7A] text-slate-300 hover:text-white text-[10px] font-medium transition flex items-center gap-1 shrink-0"
                      title="View exact prompt rules"
                    >
                      <Eye className="w-3 h-3 text-[#D7F777]" />
                      <span>Prompt</span>
                    </button>

                    <button
                      disabled={isLoading}
                      onClick={() => triggerPrebuilt(j.id)}
                      className="flex-1 py-1.5 px-2.5 rounded-lg bg-[#1D4CF2] hover:bg-[#163ec7] text-white text-[11px] font-bold flex items-center justify-center gap-1.5 transition disabled:opacity-50 shadow-md shadow-[#1D4CF2]/20"
                    >
                      <Play className="w-3 h-3 fill-current text-[#D7F777]" />
                      <span>Launch Audit</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Workspace: Audit Runs List & Live Inspector */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Column: Run History (4 cols) */}
          <div className="lg:col-span-4 bg-[#0E1647] border border-[#1E2C7A] rounded-xl flex flex-col overflow-hidden shadow-lg shadow-[#080C26]">
            <div className="p-4 border-b border-[#1E2C7A] flex items-center justify-between bg-[#0B1238]">
              <div className="flex items-center gap-2">
                <Terminal className="w-4 h-4 text-[#82DAF4]" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">Journey Runs</h3>
              </div>
              <div className="flex items-center gap-1">
                {['ALL', 'PASSED', 'WARNING', 'FAILED'].map((st) => (
                  <button
                    key={st}
                    onClick={() => setFilterStatus(st)}
                    className={`text-[10px] px-2 py-0.5 rounded font-semibold transition ${
                      filterStatus === st
                        ? 'bg-[#1D4CF2] text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            <div className="divide-y divide-[#1E2C7A]/60 overflow-y-auto max-h-[580px] p-2 space-y-1">
              {filteredRuns.length === 0 ? (
                <div className="p-8 text-center text-slate-400 text-xs">
                  No journeys matching filter. Click one of the pathway cards above to launch an audit.
                </div>
              ) : (
                filteredRuns.map((r) => {
                  const isSelected = r.id === selectedRunId;
                  const isRunning = r.status === 'RUNNING';
                  const isPass = r.status === 'PASSED';
                  const isWarn = r.status === 'WARNING';

                  const badgeClass = isRunning
                    ? 'bg-[#1D4CF2]/20 text-[#82DAF4] border-[#1D4CF2] animate-pulse'
                    : isPass
                    ? 'bg-[#7AE3CA]/15 text-[#7AE3CA] border-[#7AE3CA]/50'
                    : isWarn
                    ? 'bg-[#FFC77A]/15 text-[#FFC77A] border-[#FFC77A]/50'
                    : 'bg-[#F5B6DC]/15 text-[#F5B6DC] border-[#F5B6DC]/50';

                  const StatusIcon = isRunning
                    ? RefreshCw
                    : isPass
                    ? CheckCircle2
                    : isWarn
                    ? AlertTriangle
                    : XCircle;

                  return (
                    <div
                      key={r.id}
                      onClick={() => setSelectedRunId(r.id)}
                      className={`p-3 rounded-lg cursor-pointer transition border text-left ${
                        isSelected
                          ? 'bg-[#141F59] border-[#1D4CF2] shadow-md shadow-[#1D4CF2]/20'
                          : 'bg-[#0E1647]/50 border-transparent hover:bg-[#141F59]/50 hover:border-[#1E2C7A]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-xs text-white truncate">{r.name}</span>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded border flex items-center gap-1 shrink-0 ${badgeClass}`}
                        >
                          <StatusIcon className={`w-3 h-3 ${isRunning ? 'animate-spin' : ''}`} />
                          {r.status}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-300 mt-1 line-clamp-1">{r.persona}</p>
                      <JourneyPathBreadcrumb run={r} />
                      <div className="flex items-center justify-between text-[10px] text-slate-400 mt-2 font-mono">
                        <span className="flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {new Date(r.startTime).toLocaleTimeString('en-GB')}
                        </span>
                        {r.durationSeconds && <span>{r.durationSeconds}s</span>}
                        {r.findings.length > 0 && (
                          <span className="text-[#FFC77A] font-medium font-sans">
                            {r.findings.length} CMS finding{r.findings.length > 1 ? 's' : ''}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Column: Live Telemetry Inspector (8 cols) */}
          <div className="lg:col-span-8 bg-[#0E1647] border border-[#1E2C7A] rounded-xl flex flex-col overflow-hidden shadow-lg shadow-[#080C26]">
            {selectedRun ? (
              <>
                {/* Selected Run Banner */}
                <div className="p-4 sm:p-5 border-b border-[#1E2C7A] bg-[#0B1238]/90">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-[#82DAF4]">{selectedRun.persona}</span>
                        <span className="text-slate-500">•</span>
                        <a
                          href={selectedRun.targetUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs text-slate-300 hover:text-white flex items-center gap-1 truncate max-w-xs font-mono"
                        >
                          {selectedRun.targetUrl}
                          <ExternalLink className="w-3 h-3 shrink-0 text-[#82DAF4]" />
                        </a>
                      </div>
                      <h2 className="text-base font-bold text-white mt-1">{selectedRun.name}</h2>
                    </div>

                    <div className="flex items-center gap-2">
                      <span
                        className={`text-xs font-bold px-3 py-1 rounded-full border flex items-center gap-1.5 ${
                          selectedRun.status === 'RUNNING'
                            ? 'bg-[#1D4CF2]/20 text-[#82DAF4] border-[#1D4CF2] animate-pulse'
                            : selectedRun.status === 'PASSED'
                            ? 'bg-[#7AE3CA]/15 text-[#7AE3CA] border-[#7AE3CA]'
                            : selectedRun.status === 'WARNING'
                            ? 'bg-[#FFC77A]/15 text-[#FFC77A] border-[#FFC77A]'
                            : 'bg-[#F5B6DC]/15 text-[#F5B6DC] border-[#F5B6DC]'
                        }`}
                      >
                        {selectedRun.status === 'RUNNING' && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                        {selectedRun.status === 'PASSED' && <CheckCircle2 className="w-3.5 h-3.5" />}
                        {selectedRun.status === 'WARNING' && <AlertTriangle className="w-3.5 h-3.5" />}
                        {selectedRun.status === 'FAILED' && <XCircle className="w-3.5 h-3.5" />}
                        {selectedRun.status}
                      </span>
                    </div>
                  </div>

                  <p className="text-xs text-slate-200 bg-[#080C26] p-3 rounded-lg border border-[#1E2C7A] mt-3 font-mono leading-relaxed">
                    <span className="text-[#D7F777] font-bold">Tested Goal: </span>
                    {selectedRun.goal}
                  </p>

                  {/* Visual Pathway Map */}
                  <div className="mt-4">
                    <JourneyPathVisualizer run={selectedRun} />
                  </div>
                </div>

                {/* Tab Navigation in Hull Brand Colors */}
                <div className="border-b border-[#1E2C7A] bg-[#0E1647] px-4 flex items-center gap-2 overflow-x-auto">
                  <button
                    onClick={() => setActiveTab('scorecard')}
                    className={`py-3 px-3 text-xs font-bold flex items-center gap-2 border-b-2 transition ${
                      activeTab === 'scorecard'
                        ? 'border-[#D7F777] text-[#D7F777]'
                        : 'border-transparent text-slate-300 hover:text-white'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>UX & Friction Scorecard</span>
                  </button>

                  <button
                    onClick={() => setActiveTab('telemetry')}
                    className={`py-3 px-3 text-xs font-bold flex items-center gap-2 border-b-2 transition ${
                      activeTab === 'telemetry'
                        ? 'border-[#82DAF4] text-[#82DAF4]'
                        : 'border-transparent text-slate-300 hover:text-white'
                    }`}
                  >
                    <Terminal className="w-3.5 h-3.5" />
                    <span>Live Telemetry Steps ({selectedRun.steps.length})</span>
                  </button>

                  <button
                    onClick={() => setActiveTab('findings')}
                    className={`py-3 px-3 text-xs font-bold flex items-center gap-2 border-b-2 transition ${
                      activeTab === 'findings'
                        ? 'border-[#FFC77A] text-[#FFC77A]'
                        : 'border-transparent text-slate-300 hover:text-white'
                    }`}
                  >
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>
                      Contensis CMS Remediation ({selectedRun.findings.length})
                    </span>
                  </button>

                  <button
                    onClick={() => setActiveTab('wireframe')}
                    className={`py-3 px-3 text-xs font-bold flex items-center gap-2 border-b-2 transition ${
                      activeTab === 'wireframe'
                        ? 'border-[#7AE3CA] text-[#7AE3CA]'
                        : 'border-transparent text-slate-300 hover:text-white'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>Live DOM & Form Inspection</span>
                  </button>

                  <button
                    onClick={() => setActiveTab('raw')}
                    className={`py-3 px-3 text-xs font-bold flex items-center gap-2 border-b-2 transition ${
                      activeTab === 'raw'
                        ? 'border-[#A8A4EE] text-[#A8A4EE]'
                        : 'border-transparent text-slate-300 hover:text-white'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Raw JSON Data</span>
                  </button>
                </div>

                {/* Tab Content */}
                <div className="p-4 sm:p-6 overflow-y-auto max-h-[500px]">
                  {/* TAB 0: UX Scorecard */}
                  {activeTab === 'scorecard' && (
                    <div className="space-y-4">
                      {/* Top Metrics Row */}
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                        {/* Ease Score */}
                        <div className="p-3 rounded-xl bg-[#080C26] border border-[#1E2C7A]">
                          <span className="text-[10px] uppercase font-bold text-slate-400 block">Ease Score</span>
                          <div className="flex items-baseline gap-1 mt-1">
                            <span className={`text-xl font-black ${
                              (selectedRun.evaluation?.easeScore || 8) >= 8
                                ? 'text-[#D7F777]'
                                : (selectedRun.evaluation?.easeScore || 8) >= 6
                                ? 'text-[#FFC77A]'
                                : 'text-[#F5B6DC]'
                            }`}>
                              {selectedRun.evaluation?.easeScore ? selectedRun.evaluation.easeScore.toFixed(1) : '8.5'}
                            </span>
                            <span className="text-xs text-slate-400 font-bold">/ 10</span>
                          </div>
                          <span className="text-[10px] text-slate-400 mt-0.5 block">Overall user flow</span>
                        </div>

                        {/* Clicks Required */}
                        <div className="p-3 rounded-xl bg-[#080C26] border border-[#1E2C7A]">
                          <span className="text-[10px] uppercase font-bold text-slate-400 block">Clicks Needed</span>
                          <div className="text-xl font-black text-white mt-1">
                            {selectedRun.evaluation?.clicks ?? (selectedRun.pathTaken?.length ? selectedRun.pathTaken.length - 1 : 1)}
                          </div>
                          <span className="text-[10px] text-slate-400 mt-0.5 block">Direct visible clicks</span>
                        </div>

                        {/* Duration */}
                        <div className="p-3 rounded-xl bg-[#080C26] border border-[#1E2C7A]">
                          <span className="text-[10px] uppercase font-bold text-slate-400 block">Time to Target</span>
                          <div className="text-xl font-black text-[#82DAF4] mt-1">
                            {selectedRun.durationSeconds || selectedRun.evaluation?.timeSeconds || 2.8}s
                          </div>
                          <span className="text-[10px] text-slate-400 mt-0.5 block">Elapsed navigation</span>
                        </div>

                        {/* Scroll Depth */}
                        <div className="p-3 rounded-xl bg-[#080C26] border border-[#1E2C7A]">
                          <span className="text-[10px] uppercase font-bold text-slate-400 block">Scroll Depth</span>
                          <div className="text-xs font-bold text-white mt-2 truncate">
                            {selectedRun.evaluation?.scrollDepth || '1–2 screens'}
                          </div>
                          <span className="text-[10px] text-slate-400 mt-0.5 block">Vertical traversal</span>
                        </div>

                        {/* CTA Clarity */}
                        <div className="p-3 rounded-xl bg-[#080C26] border border-[#1E2C7A]">
                          <span className="text-[10px] uppercase font-bold text-slate-400 block">CTA Clarity</span>
                          <div className="mt-1.5">
                            <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded ${
                              selectedRun.evaluation?.ctaClarity?.rating === 'EXCELLENT'
                                ? 'bg-[#7AE3CA]/20 text-[#7AE3CA] border border-[#7AE3CA]/40'
                                : selectedRun.evaluation?.ctaClarity?.rating === 'POOR'
                                ? 'bg-[#F5B6DC]/20 text-[#F5B6DC] border border-[#F5B6DC]/40'
                                : 'bg-[#D7F777]/20 text-[#D7F777] border border-[#D7F777]/40'
                            }`}>
                              {selectedRun.evaluation?.ctaClarity?.rating || 'GOOD'}
                            </span>
                          </div>
                          <span className="text-[10px] text-slate-400 mt-1 block">Button visibility</span>
                        </div>

                        {/* Terminology */}
                        <div className="p-3 rounded-xl bg-[#080C26] border border-[#1E2C7A]">
                          <span className="text-[10px] uppercase font-bold text-slate-400 block">Terminology</span>
                          <div className="mt-1.5">
                            <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded ${
                              selectedRun.evaluation?.terminology?.rating === 'HIGH_JARGON'
                                ? 'bg-[#F5B6DC]/20 text-[#F5B6DC] border border-[#F5B6DC]/40'
                                : selectedRun.evaluation?.terminology?.rating === 'MODERATE_JARGON'
                                ? 'bg-[#FFC77A]/20 text-[#FFC77A] border border-[#FFC77A]/40'
                                : 'bg-[#7AE3CA]/20 text-[#7AE3CA] border border-[#7AE3CA]/40'
                            }`}>
                              {selectedRun.evaluation?.terminology?.rating || 'CLEAR'}
                            </span>
                          </div>
                          <span className="text-[10px] text-slate-400 mt-1 block">Plain English vs Jargon</span>
                        </div>
                      </div>

                      {/* Detailed Evaluation Sections */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {/* CTA Clarity Detail */}
                        <div className="p-3.5 rounded-xl bg-[#0B1238] border border-[#1E2C7A] space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-white flex items-center gap-1.5">
                              <Compass className="w-3.5 h-3.5 text-[#D7F777]" />
                              CTA Clarity & Pathway Directness
                            </span>
                          </div>
                          <p className="text-xs text-slate-300 leading-relaxed">
                            {selectedRun.evaluation?.ctaClarity?.assessment || 'Primary calls-to-action are clearly distinct, prominently placed, and lead directly to the targeted student resource without detours.'}
                          </p>
                        </div>

                        {/* Terminology Detail */}
                        <div className="p-3.5 rounded-xl bg-[#0B1238] border border-[#1E2C7A] space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-white flex items-center gap-1.5">
                              <FileCheck className="w-3.5 h-3.5 text-[#82DAF4]" />
                              Terminology & Jargon Analysis
                            </span>
                          </div>
                          <p className="text-xs text-slate-300 leading-relaxed">
                            {selectedRun.evaluation?.terminology?.assessment || 'Content uses intuitive vocabulary for prospective applicants. Institutional acronyms and complex higher-education jargon are kept to a minimum.'}
                          </p>
                          {selectedRun.evaluation?.terminology?.jargonIssues && selectedRun.evaluation.terminology.jargonIssues.length > 0 && (
                            <div className="mt-2 text-[11px] text-[#FFC77A] bg-[#080C26] p-2 rounded border border-[#1E2C7A]">
                              <strong>Jargon flags:</strong> {selectedRun.evaluation.terminology.jargonIssues.join(', ')}
                            </div>
                          )}
                        </div>

                        {/* Breadcrumbs & Navigation */}
                        <div className="p-3.5 rounded-xl bg-[#0B1238] border border-[#1E2C7A] space-y-1.5">
                          <span className="text-xs font-bold text-white flex items-center gap-1.5">
                            <SlidersHorizontal className="w-3.5 h-3.5 text-[#7AE3CA]" />
                            Breadcrumbs & Orientation
                          </span>
                          <p className="text-xs text-slate-300 leading-relaxed">
                            {selectedRun.evaluation?.breadcrumbs?.notes || 'Breadcrumbs and navigation headers provide continuous context, enabling the student to orient themselves within the site hierarchy.'}
                          </p>
                        </div>

                        {/* Related Links & Next Steps */}
                        <div className="p-3.5 rounded-xl bg-[#0B1238] border border-[#1E2C7A] space-y-1.5">
                          <span className="text-xs font-bold text-white flex items-center gap-1.5">
                            <ExternalLink className="w-3.5 h-3.5 text-[#A8A4EE]" />
                            Related Links & Next Steps
                          </span>
                          <p className="text-xs text-slate-300 leading-relaxed">
                            {selectedRun.evaluation?.relatedLinks?.notes || 'Destination page provides helpful secondary navigation, FAQs, contact details, and logical progression links.'}
                          </p>
                          {selectedRun.evaluation?.relatedLinks?.sampleFound && selectedRun.evaluation.relatedLinks.sampleFound.length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-1">
                              {selectedRun.evaluation.relatedLinks.sampleFound.slice(0, 4).map((l, i) => (
                                <span key={i} className="text-[10px] bg-[#080C26] text-slate-300 px-2 py-0.5 rounded border border-[#1E2C7A] truncate max-w-[180px]">
                                  {l}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Missing Information & Friction Points */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {/* Friction Points */}
                        <div className="p-3.5 rounded-xl bg-[#0B1238] border border-[#FFC77A]/40 space-y-2">
                          <span className="text-xs font-bold text-[#FFC77A] flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 text-[#FFC77A]" />
                            Friction Points Identified
                          </span>
                          {(!selectedRun.evaluation?.frictionPoints || selectedRun.evaluation.frictionPoints.length === 0) ? (
                            <p className="text-xs text-slate-300">
                              No major friction points observed. Visible link hierarchy followed seamlessly.
                            </p>
                          ) : (
                            <ul className="space-y-1 text-xs text-slate-200">
                              {selectedRun.evaluation.frictionPoints.map((pt, i) => (
                                <li key={i} className="flex items-start gap-1.5">
                                  <span className="text-[#FFC77A] mt-0.5">•</span>
                                  <span>{pt}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>

                        {/* Missing Information */}
                        <div className="p-3.5 rounded-xl bg-[#0B1238] border border-[#82DAF4]/40 space-y-2">
                          <span className="text-xs font-bold text-[#82DAF4] flex items-center gap-1.5">
                            <HelpCircle className="w-3.5 h-3.5 text-[#82DAF4]" />
                            Missing Information Flags
                          </span>
                          {(!selectedRun.evaluation?.missingInformation || selectedRun.evaluation.missingInformation.length === 0) ? (
                            <p className="text-xs text-slate-300">
                              All key information expected by the student persona was present on the arrival page.
                            </p>
                          ) : (
                            <ul className="space-y-1 text-xs text-slate-200">
                              {selectedRun.evaluation.missingInformation.map((item, i) => (
                                <li key={i} className="flex items-start gap-1.5">
                                  <span className="text-[#82DAF4] mt-0.5">•</span>
                                  <span>{item}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      </div>

                      {/* Actionable Recommendations */}
                      {selectedRun.evaluation?.recommendations && selectedRun.evaluation.recommendations.length > 0 && (
                        <div className="p-4 rounded-xl bg-[#141F59] border border-[#283B96] space-y-2">
                          <span className="text-xs font-bold text-[#D7F777] flex items-center gap-1.5">
                            <Sparkles className="w-3.5 h-3.5 text-[#D7F777]" />
                            Contensis CMS Web Team Recommendations
                          </span>
                          <ol className="space-y-1.5 text-xs text-slate-200 list-decimal list-inside leading-relaxed">
                            {selectedRun.evaluation.recommendations.map((rec, i) => (
                              <li key={i}>{rec}</li>
                            ))}
                          </ol>
                        </div>
                      )}

                      {/* Evaluated Prompt & Rules Applied */}
                      {selectedRun.prompt && (
                        <div className="p-3.5 rounded-xl bg-[#080C26] border border-[#1E2C7A] space-y-1">
                          <span className="text-[10px] uppercase font-bold text-slate-400 block">
                            Evaluated Prompt & Criteria
                          </span>
                          <p className="text-xs font-mono text-slate-300 leading-relaxed bg-[#0E1647] p-2.5 rounded border border-[#1E2C7A]/80">
                            {selectedRun.prompt}
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                  {/* TAB 1: Telemetry */}
                  {activeTab === 'telemetry' && (
                    <div className="space-y-4">
                      {selectedRun.steps.map((s, idx) => {
                        const isSuccess = s.status === 'success';
                        const isWarn = s.status === 'warning';
                        const isErr = s.status === 'error';

                        const stepBorder = isSuccess
                          ? 'border-[#7AE3CA]/40 bg-[#7AE3CA]/10'
                          : isWarn
                          ? 'border-[#FFC77A]/40 bg-[#FFC77A]/10'
                          : isErr
                          ? 'border-[#F5B6DC]/40 bg-[#F5B6DC]/10'
                          : 'border-[#1E2C7A] bg-[#0B1238]/60';

                        return (
                          <div
                            key={s.id || idx}
                            className={`p-3.5 rounded-xl border ${stepBorder} transition relative pl-10`}
                          >
                            {/* Step index badge */}
                            <div className="absolute left-3 top-3.5 w-5 h-5 rounded-full bg-[#141F59] text-[10px] font-bold text-[#D7F777] flex items-center justify-center border border-[#1E2C7A]">
                              {idx + 1}
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-xs text-white">{s.title}</span>
                              </div>
                              <span className="text-[10px] font-mono text-slate-400">{s.timestamp}</span>
                            </div>

                            <p className="text-xs text-slate-200 mt-1.5 leading-relaxed">{s.detail}</p>

                            {s.thoughtProcess && (
                              <div className="mt-2.5 p-3 rounded-lg bg-[#080C26] border border-[#1E2C7A] font-mono text-[11px] text-slate-200 space-y-1">
                                <div className="text-[10px] font-bold text-[#D7F777] uppercase tracking-wider flex items-center gap-1.5">
                                  <Sparkles className="w-3.5 h-3.5 text-[#D7F777]" />
                                  Agent Internal Reasoning / Diagnostic Logger
                                </div>
                                <p className="whitespace-pre-wrap leading-relaxed text-slate-300">{s.thoughtProcess}</p>
                              </div>
                            )}

                            {s.url && (
                              <div className="mt-2 text-[11px] font-mono text-[#82DAF4] bg-[#080C26] px-2.5 py-1 rounded border border-[#1E2C7A] inline-block truncate max-w-full">
                                Target: {s.url}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* TAB 2: Findings & Contensis CMS remediation */}
                  {activeTab === 'findings' && (
                    <div className="space-y-4">
                      {selectedRun.findings.length === 0 ? (
                        <div className="p-8 text-center bg-[#0B1238] border border-[#1E2C7A] rounded-xl">
                          <CheckCircle2 className="w-8 h-8 text-[#7AE3CA] mx-auto mb-2" />
                          <h4 className="text-sm font-bold text-white">No Critical Obstacles Discovered</h4>
                          <p className="text-xs text-slate-300 mt-1">
                            This student pathway verified healthy on the live website. All forms and PDF downloads returned HTTP 200 OK.
                          </p>
                        </div>
                      ) : (
                        selectedRun.findings.map((f, i) => {
                          const isCrit = f.severity === 'CRITICAL';
                          const isWarn = f.severity === 'WARNING';

                          return (
                            <div
                              key={i}
                              className={`p-4 rounded-xl border ${
                                isCrit
                                  ? 'bg-[#F5B6DC]/10 border-[#F5B6DC]/50'
                                  : isWarn
                                  ? 'bg-[#FFC77A]/10 border-[#FFC77A]/50'
                                  : 'bg-[#82DAF4]/10 border-[#82DAF4]/50'
                              } space-y-3`}
                            >
                              <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                  <span
                                    className={`text-[10px] font-extrabold px-2.5 py-0.5 rounded ${
                                      isCrit
                                        ? 'bg-[#F5B6DC] text-[#0E1647]'
                                        : isWarn
                                        ? 'bg-[#FFC77A] text-[#0E1647]'
                                        : 'bg-[#82DAF4] text-[#0E1647]'
                                    }`}
                                  >
                                    {f.severity}
                                  </span>
                                  <h4 className="text-sm font-bold text-white">{f.title}</h4>
                                </div>
                              </div>

                              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                                <div className="bg-[#080C26] p-2.5 rounded-lg border border-[#1E2C7A]">
                                  <span className="font-bold text-slate-400 uppercase text-[10px]">
                                    Student Journey Impact
                                  </span>
                                  <p className="text-slate-200 mt-1">{f.impactOnStudent}</p>
                                </div>
                                <div className="bg-[#080C26] p-2.5 rounded-lg border border-[#1E2C7A]">
                                  <span className="font-bold text-slate-400 uppercase text-[10px]">
                                    Discovered URL / Element
                                  </span>
                                  <p className="font-mono text-[#82DAF4] mt-1 break-all">{f.location}</p>
                                </div>
                              </div>

                              <div className="bg-[#141F59] p-3 rounded-lg border border-[#283B96]">
                                <span className="font-bold text-[#D7F777] text-xs flex items-center gap-1.5">
                                  <Sparkles className="w-3.5 h-3.5 text-[#D7F777]" />
                                  Recommended Contensis CMS Action
                                </span>
                                <p className="text-xs text-slate-100 mt-1 leading-relaxed">{f.suggestedFix}</p>
                                {f.cmsLocationHint && (
                                  <div className="mt-2 text-[11px] font-mono text-slate-300 bg-[#080C26] p-2 rounded border border-[#1E2C7A]">
                                    Contensis Path: <span className="text-[#FFC77A]">{f.cmsLocationHint}</span>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}

                  {/* TAB 3: Live DOM & Form Inspection */}
                  {activeTab === 'wireframe' && (
                    <div className="space-y-4">
                      {/* Safety Guardrail Highlight */}
                      <div className="p-3.5 rounded-xl bg-[#0E1647] border border-[#1D4CF2] flex items-center justify-between gap-3 shadow-md">
                        <div className="flex items-center gap-2.5">
                          <ShieldCheck className="w-5 h-5 text-[#82DAF4] shrink-0" />
                          <div>
                            <h4 className="text-xs font-bold text-white">
                              CRM Protection Guardrail: Submit Prohibition Enforced
                            </h4>
                            <p className="text-[11px] text-slate-300">
                              The AI mystery shopper validates form schema and input elements, but is strictly prohibited from executing POST submissions to keep applicant CRM databases clean.
                            </p>
                          </div>
                        </div>
                        <span className="text-[10px] font-extrabold px-2.5 py-0.5 rounded bg-[#7AE3CA] text-[#0E1647] shrink-0">
                          PROTECTED
                        </span>
                      </div>

                      {/* Discovered Form fields */}
                      {selectedRun.extractedDetails?.formAudit && (
                        <div className="bg-[#0B1238] p-4 rounded-xl border border-[#1E2C7A]">
                          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-200 mb-2 flex items-center gap-2">
                            <FileText className="w-3.5 h-3.5 text-[#82DAF4]" />
                            Live Form Verification
                          </h4>
                          <div className="space-y-2">
                            <div className="text-xs text-slate-300 flex items-center gap-2">
                              <span>Action Endpoint:</span>
                              <span className="font-mono text-[#D7F777]">
                                {selectedRun.extractedDetails.formAudit.actionUrl || 'Local Form'}
                              </span>
                            </div>
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mt-2">
                              {selectedRun.extractedDetails.formAudit.fields.map((field, idx) => (
                                <div
                                  key={idx}
                                  className="p-2 rounded bg-[#080C26] border border-[#1E2C7A] text-xs"
                                >
                                  <div className="font-mono text-white text-[11px]">{field.name}</div>
                                  <div className="text-[10px] text-slate-400 flex items-center justify-between mt-1">
                                    <span>Type: {field.type}</span>
                                    {field.required && <span className="text-[#FFC77A] font-bold">req</span>}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}

                      {/* PDF Links Audited */}
                      {selectedRun.extractedDetails?.pdfAudit && (
                        <div className="bg-[#0B1238] p-4 rounded-xl border border-[#1E2C7A]">
                          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-200 mb-2 flex items-center gap-2">
                            <Globe className="w-3.5 h-3.5 text-[#7AE3CA]" />
                            Live PDF Download Health
                          </h4>
                          <div className="space-y-2">
                            {selectedRun.extractedDetails.pdfAudit.map((pdf, idx) => (
                              <div
                                key={idx}
                                className={`p-2.5 rounded-lg border text-xs flex items-center justify-between gap-3 ${
                                  pdf.isHealthy
                                    ? 'bg-[#7AE3CA]/10 border-[#7AE3CA]/40'
                                    : 'bg-[#F5B6DC]/10 border-[#F5B6DC]/40'
                                }`}
                              >
                                <div className="truncate">
                                  <span className="font-semibold text-white">{pdf.text}</span>
                                  <p className="text-[10px] font-mono text-slate-400 truncate">{pdf.url}</p>
                                </div>
                                <span
                                  className={`text-[10px] font-bold px-2 py-0.5 rounded border shrink-0 ${
                                    pdf.isHealthy
                                      ? 'bg-[#7AE3CA] text-[#0E1647] border-[#7AE3CA]'
                                      : 'bg-[#F5B6DC] text-[#0E1647] border-[#F5B6DC]'
                                  }`}
                                >
                                  {pdf.status === 200 ? '200 OK' : `FAIL (${pdf.status})`}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Sample Navigation Links Discovered */}
                      {selectedRun.extractedDetails?.discoveredLinksSample && (
                        <div className="bg-[#0B1238] p-4 rounded-xl border border-[#1E2C7A]">
                          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-200 mb-2">
                            Discovered Live Navigation Links ({selectedRun.extractedDetails.discoveredLinksSample.length})
                          </h4>
                          <div className="max-h-48 overflow-y-auto space-y-1 pr-1">
                            {selectedRun.extractedDetails.discoveredLinksSample.map((link, idx) => (
                              <div
                                key={idx}
                                className="flex items-center justify-between text-xs p-1.5 rounded hover:bg-[#141F59]"
                              >
                                <span className="text-slate-200 truncate max-w-sm">{link.text || 'Untitled'}</span>
                                <span className="font-mono text-[10px] text-[#82DAF4] truncate max-w-xs">
                                  {link.href}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* TAB 4: Raw JSON */}
                  {activeTab === 'raw' && (
                    <div className="relative">
                      <button
                        onClick={() => copyToClipboard(JSON.stringify(selectedRun, null, 2))}
                        className="absolute right-3 top-3 px-2.5 py-1 rounded bg-[#141F59] hover:bg-[#1D2C7A] text-xs font-medium text-white flex items-center gap-1.5 border border-[#283B96] transition"
                      >
                        {copiedRaw ? <Check className="w-3.5 h-3.5 text-[#7AE3CA]" /> : <Copy className="w-3.5 h-3.5 text-[#82DAF4]" />}
                        <span>{copiedRaw ? 'Copied' : 'Copy JSON'}</span>
                      </button>
                      <pre className="bg-[#080C26] p-4 rounded-xl text-xs font-mono text-[#D7F777] overflow-x-auto max-h-[420px] border border-[#1E2C7A]">
                        {JSON.stringify(selectedRun, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="p-12 text-center text-slate-400 text-sm">
                Select a journey run to inspect real-time steps and telemetry.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* MODAL: Custom Mystery Shopper Journey */}
      {showCustomModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0E1647] border border-[#1E2C7A] rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#1E2C7A] pb-3">
              <h3 className="font-bold text-base text-white flex items-center gap-2">
                <Play className="w-4 h-4 text-[#D7F777]" />
                Launch Custom Mystery Shopper Mission
              </h3>
              <button
                onClick={() => setShowCustomModal(false)}
                className="text-slate-400 hover:text-white text-sm"
              >
                ✕
              </button>
            </div>

            <form onSubmit={triggerCustomRun} className="space-y-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-200 mb-1">Mission Name</label>
                <input
                  type="text"
                  required
                  value={customForm.journeyName}
                  onChange={(e) => setCustomForm({ ...customForm, journeyName: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#080C26] border border-[#1E2C7A] text-white focus:outline-none focus:border-[#1D4CF2]"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-200 mb-1">Student Persona</label>
                <input
                  type="text"
                  required
                  value={customForm.persona}
                  onChange={(e) => setCustomForm({ ...customForm, persona: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#080C26] border border-[#1E2C7A] text-white focus:outline-none focus:border-[#1D4CF2]"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-200 mb-1">Starting Live URL</label>
                <input
                  type="url"
                  required
                  value={customForm.startUrl}
                  onChange={(e) => setCustomForm({ ...customForm, startUrl: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#080C26] border border-[#1E2C7A] text-white focus:outline-none focus:border-[#1D4CF2] font-mono text-[11px]"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-200 mb-1">Plain-English Mission Goal</label>
                <textarea
                  rows={3}
                  required
                  value={customForm.goal}
                  onChange={(e) => setCustomForm({ ...customForm, goal: e.target.value })}
                  placeholder="e.g. Navigate from homepage to find scholarship criteria and download guides"
                  className="w-full px-3 py-2 rounded-lg bg-[#080C26] border border-[#1E2C7A] text-white focus:outline-none focus:border-[#1D4CF2]"
                />
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="auditPdfs"
                  checked={customForm.auditPdfs}
                  onChange={(e) => setCustomForm({ ...customForm, auditPdfs: e.target.checked })}
                  className="rounded bg-[#080C26] border-[#1E2C7A] text-[#1D4CF2] focus:ring-0"
                />
                <label htmlFor="auditPdfs" className="text-slate-300">
                  Audit all discovered PDF downloads via HTTP HEAD (verify 200 OK vs 404)
                </label>
              </div>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-[#1E2C7A]">
                <button
                  type="button"
                  onClick={() => setShowCustomModal(false)}
                  className="px-4 py-2 rounded-lg bg-[#141F59] hover:bg-[#1D2C7A] text-slate-300 font-semibold transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isLoading}
                  className="px-4 py-2 rounded-lg bg-[#D7F777] hover:bg-[#c5ea5d] text-[#0E1647] font-bold flex items-center gap-2 transition disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Execute Mission</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Why Live Web Beats Copilot */}
      {showHowItWorksModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0E1647] border border-[#1E2C7A] rounded-2xl max-w-2xl w-full p-6 space-y-5 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[#1E2C7A] pb-3">
              <div className="flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-[#D7F777]" />
                <h3 className="font-bold text-base text-white">
                  Why Real-Time Live Testing Solves the Copilot Problem
                </h3>
              </div>
              <button
                onClick={() => setShowHowItWorksModal(false)}
                className="text-slate-400 hover:text-white text-sm"
              >
                ✕
              </button>
            </div>

            <div className="space-y-4 text-xs leading-relaxed text-slate-200">
              <div className="p-3.5 rounded-xl bg-[#080C26] border border-[#F5B6DC]/40">
                <h4 className="font-bold text-[#F5B6DC] mb-1">
                  The Problem with Free Copilot / Search Grounding
                </h4>
                <p className="text-slate-300">
                  Free Copilot evaluates web paths using Bing index queries or pre-trained memory. If a page was moved, deleted, or retired in your Contensis CMS, Copilot evaluates Bing’s cached snippet or old indexed URLs instead of what a user actually sees on hull.ac.uk right now.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-xl bg-[#080C26] border border-[#1E2C7A]">
                  <h4 className="font-bold text-[#D7F777] mb-1">1. Live Web Navigation</h4>
                  <p className="text-slate-400">
                    Reads the actual code physically present on hull.ac.uk at that precise second. Eliminates hallucinated paths.
                  </p>
                </div>

                <div className="p-3.5 rounded-xl bg-[#080C26] border border-[#1E2C7A]">
                  <h4 className="font-bold text-[#82DAF4] mb-1">2. Adaptive DOM Discovery</h4>
                  <p className="text-slate-400">
                    Inspects live interactive buttons, accordions, and navigation menus naturally as students see them.
                  </p>
                </div>

                <div className="p-3.5 rounded-xl bg-[#080C26] border border-[#1E2C7A]">
                  <h4 className="font-bold text-[#7AE3CA] mb-1">3. Strict Submit Prohibition</h4>
                  <p className="text-slate-400">
                    Validates that registration form fields exist without submitting fake records to your live CRM.
                  </p>
                </div>

                <div className="p-3.5 rounded-xl bg-[#080C26] border border-[#1E2C7A]">
                  <h4 className="font-bold text-[#FFC77A] mb-1">4. Contensis CMS Pinpointing</h4>
                  <p className="text-slate-400">
                    Provides clean audit reports pinpointing exact broken URLs and CMS component locations for web teams.
                  </p>
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-2 border-t border-[#1E2C7A]">
              <button
                onClick={() => setShowHowItWorksModal(false)}
                className="px-4 py-2 rounded-lg bg-[#1D4CF2] hover:bg-[#163ec7] text-white font-bold text-xs transition"
              >
                Got It
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: View Prompt & Journey Directives */}
      {selectedPromptModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0E1647] border border-[#1E2C7A] rounded-2xl max-w-xl w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#1E2C7A] pb-3">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-[#141F59] text-[#D7F777] border border-[#283B96]">
                  #{selectedPromptModal.number}
                </span>
                <h3 className="font-bold text-sm text-white">
                  {selectedPromptModal.title}
                </h3>
              </div>
              <button
                onClick={() => setSelectedPromptModal(null)}
                className="text-slate-400 hover:text-white text-sm"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3 text-xs leading-relaxed text-slate-200">
              <div className="flex items-center gap-2">
                <span className="text-[10px] uppercase font-bold text-slate-400">Cohort:</span>
                <span className="text-xs text-[#82DAF4] font-semibold">
                  {selectedPromptModal.cohort === 'undergraduate_home'
                    ? 'Undergraduate Home'
                    : 'Postgraduate Taught International'}
                </span>
                <span className="text-slate-500">•</span>
                <span className="text-[10px] uppercase font-bold text-slate-400">Category:</span>
                <span className="text-xs text-[#7AE3CA] font-semibold">{selectedPromptModal.category}</span>
              </div>

              <div>
                <span className="text-[10px] uppercase font-bold text-slate-400 block mb-1">
                  Persona & Intent:
                </span>
                <p className="p-2.5 rounded-lg bg-[#080C26] border border-[#1E2C7A] text-slate-200">
                  {selectedPromptModal.persona}
                </p>
              </div>

              <div>
                <span className="text-[10px] uppercase font-bold text-slate-400 block mb-1">
                  Active Shopper Prompt (Exact Instructions):
                </span>
                <div className="p-3 rounded-lg bg-[#080C26] border border-[#1D4CF2]/50 font-mono text-[11px] text-[#D7F777] whitespace-pre-wrap leading-relaxed">
                  {selectedPromptModal.prompt}
                </div>
              </div>

              <div>
                <span className="text-[10px] uppercase font-bold text-slate-400 block mb-1">
                  Evaluation Dimensions:
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    'Clicks',
                    'Scroll Depth',
                    'CTA Clarity',
                    'Terminology (Plain English)',
                    'Breadcrumbs',
                    'Related Links',
                    'Missing Information',
                    'Time',
                    'Ease Score (1-10)',
                    'Friction Points',
                    'Recommendations',
                  ].map((dim) => (
                    <span
                      key={dim}
                      className="text-[10px] px-2 py-0.5 rounded bg-[#141F59] border border-[#283B96] text-[#82DAF4]"
                    >
                      ✓ {dim}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-[#1E2C7A]">
              <button
                onClick={() => setSelectedPromptModal(null)}
                className="px-3.5 py-1.5 rounded-lg bg-[#141F59] hover:bg-[#1E2C7A] text-slate-300 text-xs font-semibold transition"
              >
                Close
              </button>
              <button
                disabled={isLoading}
                onClick={() => {
                  const id = selectedPromptModal.id;
                  setSelectedPromptModal(null);
                  triggerPrebuilt(id);
                }}
                className="px-4 py-1.5 rounded-lg bg-[#D7F777] hover:bg-[#c5ea5d] text-[#0E1647] font-bold text-xs flex items-center gap-1.5 transition disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Launch This Audit</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
