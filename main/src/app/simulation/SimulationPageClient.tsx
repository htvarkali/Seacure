'use client';

import Link from 'next/link';
import dynamic from 'next/dynamic';

const SimulationContent = dynamic(() => import('@/components/simulation/SimulationContent'), {
  ssr: false,
  loading: () => (
    <div className="flex min-h-[400px] flex-1 items-center justify-center bg-[#0a0a0a] text-white/50">
      Loading simulation...
    </div>
  ),
});

interface SimulationPageClientProps {
  assetId: string;
}

export default function SimulationPageClient({ assetId }: SimulationPageClientProps) {
  return (
    <div className="h-dvh min-h-screen bg-[#0a0a0a] font-mono flex flex-col overflow-hidden">
      <nav className="px-0 h-12 flex justify-between items-center bg-black z-50 border-b border-white/10">
        <div className="flex items-center h-full flex-1">
          <Link
            href={`/dashboard?asset=${encodeURIComponent(assetId)}`}
            className="px-4 h-full flex items-center border-r border-white/10 hover:bg-white/5 transition-colors"
          >
            <span className="text-[10px] uppercase tracking-widest text-white/60 hover:text-white">
              ← Back to Viewer
            </span>
          </Link>
          <div className="px-4">
            <h1 className="text-[10px] uppercase tracking-widest opacity-50 text-[#E5E6DA]">
              Arctic Patrol Simulation
            </h1>
          </div>
        </div>
        <div className="flex items-center gap-4 px-4">
          <div className="w-1.5 h-1.5 rounded-full bg-[#3B82F6] animate-pulse" />
          <div className="text-[10px] uppercase tracking-widest opacity-50 text-[#E5E6DA]">
            Mission Control Online
          </div>
        </div>
      </nav>

      <main className="flex-1 min-h-0 flex">
        <SimulationContent assetId={assetId} />
      </main>
    </div>
  );
}
