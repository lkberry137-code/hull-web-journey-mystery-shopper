import React from 'react';

interface HullBrandmarkProps {
  className?: string;
  variant?: 'light' | 'chartreuse' | 'default';
}

export function HullBrandmark({ className = 'h-9 w-auto', variant = 'light' }: HullBrandmarkProps) {
  const fillColor =
    variant === 'chartreuse'
      ? '#D7F777'
      : variant === 'default'
      ? '#1D4CF2'
      : '#FFFFFF';

  return (
    <div className="flex items-center gap-3">
      {/* Official Hull Crest SVG */}
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 160 170"
        className={className}
        fill={fillColor}
        aria-label="University of Hull Crest"
      >
        <g>
          {/* Hull Torch & Maritime Anchor Symbolism */}
          <path d="M80,5 C40,5 15,35 15,75 C15,120 80,165 80,165 C80,165 145,120 145,75 C145,35 120,5 80,5 Z" fill="none" stroke={fillColor} strokeWidth="6" />
          {/* Inner Shield Details */}
          <path d="M80,20 C50,20 30,45 30,75 C30,110 80,145 80,145 C80,145 130,110 130,75 C130,45 110,20 80,20 Z" fill={fillColor} fillOpacity="0.12" stroke={fillColor} strokeWidth="3" />
          {/* Hull Crown Motif */}
          <path d="M55,60 L65,75 L80,50 L95,75 L105,60 L105,85 L55,85 Z" fill={fillColor} />
          {/* Hull Maritime Three Crowns / Anchor Flukes */}
          <circle cx="80" cy="102" r="8" fill={fillColor} />
          <path d="M60,118 C70,128 90,128 100,118" stroke={fillColor} strokeWidth="5" strokeLinecap="round" fill="none" />
          <line x1="80" y1="92" x2="80" y2="128" stroke={fillColor} strokeWidth="4" />
        </g>
      </svg>

      {/* University of Hull Wordmark Typography */}
      <div className="flex flex-col justify-center leading-none select-none">
        <span className="text-[10px] font-extrabold tracking-[0.26em] uppercase text-slate-300">
          University of
        </span>
        <span
          className="text-2xl font-black tracking-tight uppercase"
          style={{
            color: variant === 'chartreuse' ? '#D7F777' : '#FFFFFF',
            fontFamily: 'system-ui, -apple-system, sans-serif',
          }}
        >
          HULL
        </span>
      </div>
    </div>
  );
}
